const crypto = require("crypto")
const express = require("express")

const { STATUSES, loadCatalog } = require("./catalog")
const { validateBookingRequest } = require("./validate")
const emails = require("./emails")

const REFERENCE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // no 0/O/1/I
const UNIQUE_VIOLATION = "23505"

function newReference() {
  let suffix = ""
  for (let i = 0; i < 6; i++) suffix += REFERENCE_ALPHABET[crypto.randomInt(REFERENCE_ALPHABET.length)]
  return `EP-${suffix}`
}

// Best-effort limiter. On serverless each instance has its own memory, so this only slows
// down a casual script; it is not a substitute for a CAPTCHA if abuse appears.
function createLimiter({ max, windowMs }) {
  const hits = new Map()
  return (key) => {
    const now = Date.now()
    const recent = (hits.get(key) || []).filter((t) => now - t < windowMs)
    if (recent.length >= max) {
      hits.set(key, recent)
      return false
    }
    recent.push(now)
    hits.set(key, recent)
    if (hits.size > 5000) hits.clear()
    return true
  }
}

const clientIp = (req) => (req.headers["x-forwarded-for"] || req.ip || "unknown").toString().split(",")[0].trim()

function toRow(value, reference) {
  return {
    reference,
    status: "new_request",
    package_slug: value.package.slug,
    package_title: value.package.title,
    package_days: value.package.days,
    start_date: value.startDate,
    end_date: value.endDate,
    adults: value.adults,
    children: value.children,
    travellers: value.travellers,
    rate_applied: value.estimate.rate,
    estimated_amount: value.estimate.total,
    full_name: value.fullName,
    email: value.email,
    phone: value.phone,
    country: value.country,
    add_ons: value.addOns,
    accommodation_needed: value.accommodation.needed,
    accommodation_category: value.accommodation.category,
    accommodation_room_type: value.accommodation.roomType,
    accommodation_rooms: value.accommodation.rooms,
    accommodation_notes: value.accommodation.notes,
    special_requests: value.specialRequests,
    dietary_requirements: value.dietaryRequirements,
    other_info: value.otherInfo,
  }
}

/**
 * @param {object} deps
 * @param {object} deps.supabase    service-role client (reads/writes the tourism tables)
 * @param {object} [deps.authClient] anon client used only for admin sign-in
 * @param {object} [deps.sanity]    Sanity client, for the package catalog and rates
 * @param {{send: Function}} deps.mail  `send({to, subject, html})`
 * @param {string[]} deps.adminEmails  who may use the admin endpoints
 * @param {string} deps.notifyEmail    where new-request alerts go
 */
function createTourismRouter({ supabase, authClient, sanity, mail, adminEmails, notifyEmail }) {
  const router = express.Router()
  const allowed = new Set((adminEmails || []).map((e) => e.trim().toLowerCase()).filter(Boolean))
  const submitLimiter = createLimiter({ max: 5, windowMs: 10 * 60 * 1000 })
  const loginLimiter = createLimiter({ max: 10, windowMs: 15 * 60 * 1000 })

  // ---------- public: submit a booking request ----------
  router.post("/tourism/booking-requests", async (req, res) => {
    try {
      // Honeypot: real visitors never see or fill this field. Pretend it worked.
      if (req.body && typeof req.body.website === "string" && req.body.website.trim() !== "") {
        return res.status(200).json({ success: true, reference: "EP-RECEIVED" })
      }
      if (!submitLimiter(clientIp(req))) {
        return res.status(429).json({
          success: false,
          message: "Too many requests from this connection. Please wait a few minutes and try again.",
        })
      }

      const catalog = await loadCatalog(sanity)
      const result = validateBookingRequest(req.body, catalog)
      if (!result.ok) return res.status(400).json({ success: false, message: "Please check the highlighted fields.", errors: result.errors })

      let saved = null
      for (let attempt = 0; attempt < 5 && !saved; attempt++) {
        const { data, error } = await supabase
          .from("tourism_booking_requests")
          .insert([toRow(result.value, newReference())])
          .select()
          .single()
        if (!error) {
          saved = data
        } else if (error.code !== UNIQUE_VIOLATION) {
          console.error("Tourism request insert failed:", error.message)
          return res.status(500).json({ success: false, message: "We could not save your request. Please try again." })
        }
      }
      if (!saved) {
        return res.status(500).json({ success: false, message: "We could not save your request. Please try again." })
      }

      await supabase.from("tourism_booking_status_history").insert([
        { request_id: saved.id, from_status: null, to_status: "new_request", changed_by: "customer", note: "Request submitted" },
      ])

      // Emails must never fail the submission: the request is already saved.
      const sends = [
        mail.send({ to: saved.email, ...emails.customerAcknowledgement(saved) }),
        mail.send({ to: notifyEmail, ...emails.adminNotification(saved) }),
      ]
      const outcomes = await Promise.allSettled(sends)
      outcomes.forEach((o) => o.status === "rejected" && console.error("Tourism email failed:", o.reason?.message || o.reason))

      return res.status(201).json({
        success: true,
        reference: saved.reference,
        estimatedAmount: saved.estimated_amount,
        endDate: saved.end_date,
      })
    } catch (error) {
      console.error("Tourism request failed:", error)
      return res.status(500).json({ success: false, message: "Something went wrong. Please try again." })
    }
  })

  // ---------- admin: sign in ----------
  router.post("/tourism/admin/login", async (req, res) => {
    if (!authClient) return res.status(503).json({ success: false, message: "Admin sign-in is not configured." })
    if (!loginLimiter(clientIp(req))) {
      return res.status(429).json({ success: false, message: "Too many sign-in attempts. Try again later." })
    }
    const email = String(req.body?.email || "").trim().toLowerCase()
    const password = String(req.body?.password || "")
    // Same answer for "not an admin" and "wrong password" so the allowlist is not revealed.
    const refuse = () => res.status(401).json({ success: false, message: "Incorrect email or password." })
    if (!email || !password || !allowed.has(email)) return refuse()

    const { data, error } = await authClient.auth.signInWithPassword({ email, password })
    if (error || !data?.session) return refuse()
    return res.json({ success: true, token: data.session.access_token, expiresAt: data.session.expires_at, email })
  })

  // ---------- admin: everything below needs a valid token from an allowed email ----------
  async function requireAdmin(req, res, next) {
    const header = req.headers.authorization || ""
    const token = header.startsWith("Bearer ") ? header.slice(7) : ""
    if (!token) return res.status(401).json({ success: false, message: "Sign in required." })
    try {
      const { data, error } = await supabase.auth.getUser(token)
      const email = data?.user?.email?.toLowerCase()
      if (error || !email || !allowed.has(email)) {
        return res.status(401).json({ success: false, message: "Sign in required." })
      }
      req.admin = { email }
      return next()
    } catch (error) {
      console.error("Tourism admin auth failed:", error.message)
      return res.status(401).json({ success: false, message: "Sign in required." })
    }
  }

  router.get("/tourism/admin/booking-requests", requireAdmin, async (req, res) => {
    const { data, error } = await supabase
      .from("tourism_booking_requests")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(500)
    if (error) return res.status(500).json({ success: false, message: "Could not load requests." })
    return res.json({ success: true, requests: data, statuses: STATUSES })
  })

  router.get("/tourism/admin/booking-requests/:id", requireAdmin, async (req, res) => {
    const { data: request, error } = await supabase
      .from("tourism_booking_requests")
      .select("*")
      .eq("id", req.params.id)
      .single()
    if (error || !request) return res.status(404).json({ success: false, message: "Request not found." })
    const { data: history } = await supabase
      .from("tourism_booking_status_history")
      .select("*")
      .eq("request_id", request.id)
      .order("created_at", { ascending: true })
    return res.json({ success: true, request, history: history || [], statuses: STATUSES })
  })

  router.patch("/tourism/admin/booking-requests/:id", requireAdmin, async (req, res) => {
    try {
      const { status, adminNotes, note, notifyCustomer, customerMessage } = req.body || {}
      if (status !== undefined && !Object.hasOwn(STATUSES, status)) {
        return res.status(400).json({ success: false, message: "Unknown status." })
      }
      if (adminNotes !== undefined && (typeof adminNotes !== "string" || adminNotes.length > 5000)) {
        return res.status(400).json({ success: false, message: "Internal notes must be under 5,000 characters." })
      }
      const message = typeof customerMessage === "string" ? customerMessage.trim() : ""
      if (notifyCustomer === true && (message.length < 1 || message.length > 5000)) {
        return res.status(400).json({ success: false, message: "Write the message to send to the customer (up to 5,000 characters)." })
      }

      const { data: current, error: fetchError } = await supabase
        .from("tourism_booking_requests")
        .select("*")
        .eq("id", req.params.id)
        .single()
      if (fetchError || !current) return res.status(404).json({ success: false, message: "Request not found." })

      const changes = { updated_at: new Date().toISOString() }
      if (adminNotes !== undefined) changes.admin_notes = adminNotes
      if (status !== undefined) changes.status = status

      const { data: updated, error: updateError } = await supabase
        .from("tourism_booking_requests")
        .update(changes)
        .eq("id", current.id)
        .select()
        .single()
      if (updateError) {
        console.error("Tourism update failed:", updateError.message)
        return res.status(500).json({ success: false, message: "Could not save the changes." })
      }

      if (status !== undefined && status !== current.status) {
        await supabase.from("tourism_booking_status_history").insert([
          {
            request_id: current.id,
            from_status: current.status,
            to_status: status,
            changed_by: req.admin.email,
            note: typeof note === "string" && note.trim() ? note.trim().slice(0, 1000) : null,
          },
        ])
      }

      let emailed = false
      if (notifyCustomer === true) {
        try {
          await mail.send({ to: updated.email, ...emails.customerUpdate(updated, message) })
          emailed = true
        } catch (error) {
          console.error("Tourism customer update email failed:", error.message)
        }
      }

      const { data: history } = await supabase
        .from("tourism_booking_status_history")
        .select("*")
        .eq("request_id", current.id)
        .order("created_at", { ascending: true })
      return res.json({ success: true, request: updated, history: history || [], emailed, emailRequested: notifyCustomer === true })
    } catch (error) {
      console.error("Tourism update failed:", error)
      return res.status(500).json({ success: false, message: "Could not save the changes." })
    }
  })

  return router
}

module.exports = { createTourismRouter, newReference }
