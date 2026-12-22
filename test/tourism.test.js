const test = require("node:test")
const assert = require("node:assert/strict")
const http = require("node:http")
const express = require("express")

const { calculateEstimate, DEFAULT_RATES } = require("../tourism/pricing")
const { loadCatalog, mergePackages } = require("../tourism/catalog")
const { validateBookingRequest, addDays } = require("../tourism/validate")
const { customerAcknowledgement, adminNotification } = require("../tourism/emails")
const { createTourismRouter } = require("../tourism/routes")

// ---------- pricing (PRD 4.1 / 4.2) ----------
test("solo traveller pays days x 120,000", () => {
  assert.equal(calculateEstimate({ days: 5, travellers: 1 }).total, 600000)
  assert.equal(calculateEstimate({ days: 1, travellers: 1 }).total, 120000)
  assert.equal(calculateEstimate({ days: 7, travellers: 1 }).total, 840000)
})

test("two or more travellers pay days x travellers x 100,000", () => {
  assert.equal(calculateEstimate({ days: 3, travellers: 3 }).total, 900000)
  assert.equal(calculateEstimate({ days: 1, travellers: 2 }).total, 200000)
  assert.equal(calculateEstimate({ days: 7, travellers: 2 }).total, 1400000)
  assert.equal(calculateEstimate({ days: 3, travellers: 2 }).rate, "group")
})

test("the group rate starts at exactly two travellers", () => {
  assert.equal(calculateEstimate({ days: 2, travellers: 1 }).rate, "solo")
  assert.equal(calculateEstimate({ days: 2, travellers: 2 }).rate, "group")
})

test("illustrative price table from the brochure", () => {
  const solo = { 1: 120000, 2: 240000, 3: 360000, 5: 600000, 7: 840000 }
  const group = { 1: 100000, 2: 200000, 3: 300000, 5: 500000, 7: 700000 }
  for (const d of [1, 2, 3, 5, 7]) {
    assert.equal(calculateEstimate({ days: d, travellers: 1 }).total, solo[d])
    assert.equal(calculateEstimate({ days: d, travellers: 2 }).total, group[d] * 2)
  }
})

test("rejects nonsense inputs", () => {
  assert.throws(() => calculateEstimate({ days: 0, travellers: 1 }), RangeError)
  assert.throws(() => calculateEstimate({ days: 3, travellers: 0 }), RangeError)
  assert.throws(() => calculateEstimate({ days: 3, travellers: 1.5 }), RangeError)
})

// ---------- catalog ----------
test("catalog falls back to the five built-in packages when Sanity is unreachable", async () => {
  const catalog = await loadCatalog({ fetch: async () => { throw new Error("offline") } })
  assert.deepEqual(catalog.packages.map((p) => p.days), [1, 2, 3, 5, 7])
  assert.deepEqual(catalog.rates, DEFAULT_RATES)
})

test("a Sanity document overrides, disables or adds a package", () => {
  const merged = mergePackages([
    { slug: "one-day-jos-experience", title: "One Day in Jos", days: 1, active: true },
    { slug: "two-day-plateau-adventure", active: false },
    { slug: "weekend-polo", title: "Weekend Polo", days: 2, active: true },
  ])
  assert.equal(merged.find((p) => p.slug === "one-day-jos-experience").title, "One Day in Jos")
  assert.equal(merged.some((p) => p.slug === "two-day-plateau-adventure"), false)
  assert.equal(merged.some((p) => p.slug === "weekend-polo"), true)
  assert.equal(merged.length, 5)
})

test("rates come from Sanity settings when present", async () => {
  const sanity = { fetch: async (q) => (q.includes("tourismSettings") ? { soloRatePerDay: 150000, groupRatePerPersonPerDay: 125000 } : []) }
  const catalog = await loadCatalog(sanity)
  assert.equal(catalog.rates.soloRatePerDay, 150000)
  assert.equal(calculateEstimate({ days: 2, travellers: 2, rates: catalog.rates }).total, 500000)
})

// ---------- validation ----------
const NOW = new Date("2026-12-17T10:00:00Z")
const good = () => ({
  fullName: "Ada Obi",
  email: "Ada@Example.com",
  phone: "+234 708 685 5211",
  country: "Nigeria",
  packageSlug: "three-day-plateau-discovery",
  startDate: "2027-01-10",
  adults: 2,
  children: 1,
  addOns: ["photography", "private-suv"],
  accommodationNeeded: false,
  specialRequests: "Window seats please",
})

async function catalog() {
  return loadCatalog(null)
}

test("a valid request is accepted and the server derives end date and price", async () => {
  const result = validateBookingRequest(good(), await catalog(), NOW)
  assert.equal(result.ok, true)
  assert.equal(result.value.endDate, "2027-01-12")
  assert.equal(result.value.travellers, 3)
  assert.equal(result.value.estimate.total, 900000) // PRD example: 3 days, 3 travellers
  assert.equal(result.value.email, "ada@example.com")
})

test("client-supplied price and end date are ignored", async () => {
  const body = { ...good(), estimatedAmount: 1, endDate: "2020-01-01" }
  const result = validateBookingRequest(body, await catalog(), NOW)
  assert.equal(result.value.estimate.total, 900000)
  assert.equal(result.value.endDate, "2027-01-12")
})

test("required fields and bad values produce field-level errors", async () => {
  const result = validateBookingRequest(
    { fullName: "", email: "nope", phone: "abc", country: "", packageSlug: "x", startDate: "2020-01-01", adults: 0 },
    await catalog(),
    NOW,
  )
  assert.equal(result.ok, false)
  for (const key of ["fullName", "email", "phone", "country", "packageSlug", "startDate", "adults"]) {
    assert.ok(result.errors[key], `expected an error for ${key}`)
  }
})

test("start date: today is fine, yesterday is not, impossible dates are not", async () => {
  const c = await catalog()
  assert.equal(validateBookingRequest({ ...good(), startDate: "2026-12-17" }, c, NOW).ok, true)
  assert.ok(validateBookingRequest({ ...good(), startDate: "2026-12-16" }, c, NOW).errors.startDate)
  assert.ok(validateBookingRequest({ ...good(), startDate: "2027-02-30" }, c, NOW).errors.startDate)
})

test("accommodation details are required only when help is requested", async () => {
  const c = await catalog()
  assert.equal(validateBookingRequest({ ...good(), accommodationNeeded: false }, c, NOW).ok, true)
  const missing = validateBookingRequest({ ...good(), accommodationNeeded: true }, c, NOW)
  assert.ok(missing.errors.accommodationCategory)
  assert.ok(missing.errors.accommodationRooms)
  const ok = validateBookingRequest(
    { ...good(), accommodationNeeded: true, accommodationCategory: "premium", accommodationRooms: 2 },
    c,
    NOW,
  )
  assert.equal(ok.ok, true)
  assert.equal(ok.value.accommodation.rooms, 2)
})

test("unknown add-ons and oversized groups are refused", async () => {
  const c = await catalog()
  assert.ok(validateBookingRequest({ ...good(), addOns: ["helicopter"] }, c, NOW).errors.addOns)
  assert.ok(validateBookingRequest({ ...good(), adults: 40, children: 20 }, c, NOW).errors.adults)
})

test("addDays handles month and year boundaries", () => {
  assert.equal(addDays("2026-12-30", 6), "2027-01-05")
  assert.equal(addDays("2027-02-27", 2), "2027-03-01")
})

// ---------- emails ----------
test("customer-supplied text is escaped in emails", () => {
  const request = {
    id: "1", reference: "EP-ABC234", status: "new_request", full_name: "<script>alert(1)</script> Ada",
    email: "a@b.co", phone: "1234567", country: "NG", package_title: "Three-Day Plateau Discovery",
    start_date: "2027-01-10", end_date: "2027-01-12", adults: 2, children: 0, travellers: 2,
    estimated_amount: 600000, rate_applied: "group", add_ons: [], accommodation_needed: false,
    special_requests: "<img src=x onerror=alert(1)>",
  }
  const html = adminNotification(request).html
  assert.equal(html.includes("<script>"), false)
  assert.equal(html.includes("<img src=x"), false)
  assert.ok(html.includes("&lt;script&gt;"))
  const ack = customerAcknowledgement(request)
  assert.ok(ack.html.includes("No payment is needed now"))
  assert.ok(ack.subject.includes("EP-ABC234"))
})

// ---------- routes (in-memory fakes) ----------
function fakeSupabase(users = {}) {
  const tables = { tourism_booking_requests: [], tourism_booking_status_history: [] }
  let seq = 0
  const builder = (table) => {
    let rows = tables[table]
    let op = "select"
    let payload = null
    let single = false
    let filters = []
    let order = null
    let max = null
    const run = () => {
      if (op === "insert") {
        const inserted = payload.map((r) => ({ id: `id-${++seq}`, created_at: new Date(Date.now() + seq).toISOString(), ...r }))
        if (table === "tourism_booking_requests") {
          for (const r of inserted) {
            if (rows.some((x) => x.reference === r.reference)) return { data: null, error: { code: "23505", message: "dup" } }
          }
        }
        rows.push(...inserted)
        const copies = inserted.map((r) => ({ ...r }))
        return { data: single ? copies[0] : copies, error: null }
      }
      let matched = rows.filter((r) => filters.every(([k, v]) => r[k] === v))
      if (op === "update") {
        matched.forEach((r) => Object.assign(r, payload))
      }
      if (order) matched = [...matched].sort((a, b) => (a[order.col] < b[order.col] ? -1 : 1) * (order.asc ? 1 : -1))
      if (max) matched = matched.slice(0, max)
      matched = matched.map((r) => ({ ...r })) // like a real database: callers get copies, not live rows
      if (single) return matched.length ? { data: matched[0], error: null } : { data: null, error: { message: "none" } }
      return { data: matched, error: null }
    }
    const api = {
      insert(p) { op = "insert"; payload = p; return api },
      update(p) { op = "update"; payload = p; return api },
      select() { return api },
      eq(k, v) { filters.push([k, v]); return api },
      order(col, o) { order = { col, asc: o?.ascending !== false }; return api },
      limit(n) { max = n; return api },
      single() { single = true; return api },
      then(resolve, reject) { try { resolve(run()) } catch (e) { reject(e) } },
    }
    return api
  }
  return {
    tables,
    from: builder,
    auth: {
      getUser: async (token) => (users[token] ? { data: { user: { email: users[token] } }, error: null } : { data: null, error: { message: "bad" } }),
    },
  }
}

async function withServer(deps, fn) {
  const app = express()
  app.use(express.json())
  app.use("/api", createTourismRouter(deps))
  const server = http.createServer(app)
  await new Promise((r) => server.listen(0, r))
  const base = `http://127.0.0.1:${server.address().port}/api`
  const call = async (method, path, body, token) => {
    const res = await fetch(base + path, {
      method,
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
    return { status: res.status, body: await res.json() }
  }
  try { await fn(call) } finally { server.close() }
}

function deps(overrides = {}) {
  const sent = []
  const supabase = fakeSupabase({ "admin-token": "team@experienceplateau.com", "other-token": "stranger@example.com" })
  return {
    sent,
    supabase,
    deps: {
      supabase,
      sanity: null,
      mail: { send: async (m) => { sent.push(m) } },
      adminEmails: ["team@experienceplateau.com"],
      notifyEmail: "bookings@experienceplateau.com",
      authClient: {
        auth: {
          signInWithPassword: async ({ email, password }) =>
            password === "right" ? { data: { session: { access_token: "admin-token", expires_at: 123 } }, error: null } : { data: null, error: { message: "bad" } },
        },
      },
      ...overrides,
    },
  }
}

function futureBody(extra = {}) {
  const d = new Date(); d.setUTCDate(d.getUTCDate() + 30)
  return { ...good(), startDate: d.toISOString().slice(0, 10), ...extra }
}

test("POST submits a request: saved as New Request, both emails sent, no payment", async () => {
  const { deps: d, sent, supabase } = deps()
  await withServer(d, async (call) => {
    const res = await call("POST", "/tourism/booking-requests", futureBody())
    assert.equal(res.status, 201)
    assert.match(res.body.reference, /^EP-[A-Z2-9]{6}$/)
    assert.equal(res.body.estimatedAmount, 900000)
    assert.equal(res.body.id, undefined)
    const row = supabase.tables.tourism_booking_requests[0]
    assert.equal(row.status, "new_request")
    assert.equal(supabase.tables.tourism_booking_status_history.length, 1)
    assert.deepEqual(sent.map((m) => m.to).sort(), ["ada@example.com", "bookings@experienceplateau.com"])
  })
})

test("POST with invalid data returns field errors and saves nothing", async () => {
  const { deps: d, sent, supabase } = deps()
  await withServer(d, async (call) => {
    const res = await call("POST", "/tourism/booking-requests", futureBody({ email: "bad", adults: 0 }))
    assert.equal(res.status, 400)
    assert.ok(res.body.errors.email && res.body.errors.adults)
    assert.equal(supabase.tables.tourism_booking_requests.length, 0)
    assert.equal(sent.length, 0)
  })
})

test("a filled honeypot is silently dropped", async () => {
  const { deps: d, sent, supabase } = deps()
  await withServer(d, async (call) => {
    const res = await call("POST", "/tourism/booking-requests", futureBody({ website: "http://spam.example" }))
    assert.equal(res.status, 200)
    assert.equal(supabase.tables.tourism_booking_requests.length, 0)
    assert.equal(sent.length, 0)
  })
})

test("a failing email does not fail the submission", async () => {
  const { deps: d, supabase } = deps({ mail: { send: async () => { throw new Error("postmark down") } } })
  await withServer(d, async (call) => {
    const res = await call("POST", "/tourism/booking-requests", futureBody())
    assert.equal(res.status, 201)
    assert.equal(supabase.tables.tourism_booking_requests.length, 1)
  })
})

test("the sixth submission from one address in ten minutes is rate limited", async () => {
  const { deps: d } = deps()
  await withServer(d, async (call) => {
    for (let i = 0; i < 5; i++) assert.equal((await call("POST", "/tourism/booking-requests", futureBody())).status, 201)
    assert.equal((await call("POST", "/tourism/booking-requests", futureBody())).status, 429)
  })
})

test("admin endpoints refuse anonymous and non-allowlisted callers", async () => {
  const { deps: d } = deps()
  await withServer(d, async (call) => {
    assert.equal((await call("GET", "/tourism/admin/booking-requests")).status, 401)
    assert.equal((await call("GET", "/tourism/admin/booking-requests", null, "nope")).status, 401)
    assert.equal((await call("GET", "/tourism/admin/booking-requests", null, "other-token")).status, 401)
    assert.equal((await call("PATCH", "/tourism/admin/booking-requests/x", { status: "confirmed" }, "other-token")).status, 401)
  })
})

test("admin login: only allowlisted emails with the right password get a token", async () => {
  const { deps: d } = deps()
  await withServer(d, async (call) => {
    assert.equal((await call("POST", "/tourism/admin/login", { email: "team@experienceplateau.com", password: "wrong" })).status, 401)
    assert.equal((await call("POST", "/tourism/admin/login", { email: "stranger@example.com", password: "right" })).status, 401)
    const ok = await call("POST", "/tourism/admin/login", { email: "Team@ExperiencePlateau.com", password: "right" })
    assert.equal(ok.status, 200)
    assert.equal(ok.body.token, "admin-token")
  })
})

test("admin can list, open, change status with history, and email the customer", async () => {
  const { deps: d, sent } = deps()
  await withServer(d, async (call) => {
    const created = await call("POST", "/tourism/booking-requests", futureBody())
    sent.length = 0
    const list = await call("GET", "/tourism/admin/booking-requests", null, "admin-token")
    assert.equal(list.body.requests.length, 1)
    const id = list.body.requests[0].id

    const detail = await call("GET", `/tourism/admin/booking-requests/${id}`, null, "admin-token")
    assert.equal(detail.body.request.reference, created.body.reference)

    const bad = await call("PATCH", `/tourism/admin/booking-requests/${id}`, { status: "approved" }, "admin-token")
    assert.equal(bad.status, 400)

    const noMessage = await call("PATCH", `/tourism/admin/booking-requests/${id}`, { status: "quotation_sent", notifyCustomer: true }, "admin-token")
    assert.equal(noMessage.status, 400)

    const patched = await call(
      "PATCH",
      `/tourism/admin/booking-requests/${id}`,
      { status: "quotation_sent", adminNotes: "Polo confirmed with Jos club", notifyCustomer: true, customerMessage: "Your quotation is attached.\nTotal: ₦950,000" },
      "admin-token",
    )
    assert.equal(patched.status, 200)
    assert.equal(patched.body.request.status, "quotation_sent")
    assert.equal(patched.body.request.admin_notes, "Polo confirmed with Jos club")
    assert.equal(patched.body.emailed, true)
    assert.equal(patched.body.history.length, 2)
    assert.equal(patched.body.history[1].from_status, "new_request")
    assert.equal(patched.body.history[1].changed_by, "team@experienceplateau.com")
    assert.equal(sent.length, 1)
    assert.equal(sent[0].to, "ada@example.com")
    assert.ok(sent[0].html.includes("Total: ₦950,000"))
  })
})

test("a request is never confirmed by the public endpoint", async () => {
  const { deps: d, supabase } = deps()
  await withServer(d, async (call) => {
    await call("POST", "/tourism/booking-requests", futureBody({ status: "confirmed" }))
    assert.equal(supabase.tables.tourism_booking_requests[0].status, "new_request")
  })
})
