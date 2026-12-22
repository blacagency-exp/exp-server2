// Email builders for the tourism booking flow. Every piece of customer-supplied text is escaped:
// the older booking emails interpolate raw input into HTML, these must not.

const { ADD_ONS, ACCOMMODATION_CATEGORIES, STATUSES } = require("./catalog")

const SUPPORT_EMAIL = "bookings@experienceplateau.com"
const SUPPORT_PHONE = "+234-708-685-5211"

const esc = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")

const multiline = (value) => esc(value).replace(/\r?\n/g, "<br>")
const naira = (amount) => `₦${Number(amount).toLocaleString("en-US")}`
const formatDate = (iso) =>
  new Date(`${String(iso).slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "long",
    year: "numeric",
  })

const frontendUrl = () => (process.env.FRONTEND_URL || "https://www.experienceplateau.com").replace(/\/$/, "")

function shell(title, body) {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  body { font-family: Arial, sans-serif; line-height: 1.6; color: #1f2a0f; margin: 0; background: #f4f7ee; }
  .container { max-width: 620px; margin: 0 auto; padding: 20px; }
  .header { background: #141E03; color: #97E12B; padding: 22px 24px; border-radius: 10px 10px 0 0; }
  .header h1 { margin: 0; font-size: 22px; }
  .content { background: #ffffff; padding: 24px; border: 1px solid #dfe8cf; border-top: 0; border-radius: 0 0 10px 10px; }
  table.details { width: 100%; border-collapse: collapse; margin: 12px 0 20px; }
  table.details td { padding: 8px 0; border-bottom: 1px solid #edf2e2; vertical-align: top; font-size: 14px; }
  table.details td.label { width: 38%; color: #5A8E00; font-weight: bold; padding-right: 12px; }
  .notice { background: #f1f8e3; border: 1px solid #cfe5a3; border-radius: 8px; padding: 14px 16px; font-size: 14px; }
  .button { display: inline-block; background: #5A8E00; color: #ffffff !important; padding: 12px 26px; border-radius: 6px; text-decoration: none; font-weight: bold; }
  .footer { text-align: center; color: #5b6648; font-size: 13px; padding: 18px 8px 0; }
</style>
</head>
<body>
<div class="container">
  <div class="header"><h1>${esc(title)}</h1></div>
  <div class="content">${body}</div>
  <div class="footer">Experience Plateau &middot; ${SUPPORT_EMAIL} &middot; ${SUPPORT_PHONE}</div>
</div>
</body>
</html>`
}

const row = (label, value) =>
  value === null || value === undefined || value === ""
    ? ""
    : `<tr><td class="label">${esc(label)}</td><td>${value}</td></tr>`

function addOnLabels(keys) {
  return (keys || []).map((key) => ADD_ONS[key] || key)
}

function accommodationSummary(request) {
  if (!request.accommodation_needed) return "Not requested"
  const parts = [
    ACCOMMODATION_CATEGORIES[request.accommodation_category] || request.accommodation_category,
    request.accommodation_room_type,
    request.accommodation_rooms ? `${request.accommodation_rooms} room(s)` : null,
  ].filter(Boolean)
  return parts.join(" · ")
}

function tripRows(request) {
  const children = request.children ? `, ${request.children} child${request.children === 1 ? "" : "ren"}` : ""
  return [
    row("Reference", `<strong>${esc(request.reference)}</strong>`),
    row("Package", esc(request.package_title)),
    row("Dates", `${esc(formatDate(request.start_date))} to ${esc(formatDate(request.end_date))}`),
    row("Travellers", `${esc(request.adults)} adult${request.adults === 1 ? "" : "s"}${esc(children)}`),
    row("Estimated package price", esc(naira(request.estimated_amount))),
  ].join("")
}

const PRICE_NOTE =
  "The estimate covers the experience package only. It excludes hotel accommodation and any add-ons, and the final quotation may vary with your selected activities, group size and special arrangements."

function customerAcknowledgement(request) {
  const body = `
    <p>Hi ${esc(request.full_name.split(" ")[0])},</p>
    <p>Your booking request has been received. Our team will review your selections and contact you with your final itinerary and quotation. <strong>Your booking will only be confirmed after the arrangements and payment have been finalised.</strong></p>
    <table class="details">${tripRows(request)}</table>
    <div class="notice">${esc(PRICE_NOTE)}</div>
    <p><strong>What happens next</strong></p>
    <ul>
      <li>We review your request and check availability for your dates.</li>
      <li>We send you your final itinerary and quotation.</li>
      <li>You accept the quotation, then make payment as our team directs. <strong>No payment is needed now.</strong></li>
      <li>We verify payment and confirm your booking.</li>
    </ul>
    <p>Questions? Reply to this email and quote <strong>${esc(request.reference)}</strong>.</p>`
  return { subject: `Booking request received – ${request.reference}`, html: shell("Booking request received", body) }
}

function adminNotification(request) {
  const link = `${frontendUrl()}/admin/tourism/requests/${encodeURIComponent(request.id)}`
  const addOns = addOnLabels(request.add_ons)
  const body = `
    <p>A new tourism booking request has been submitted.</p>
    <table class="details">
      ${tripRows(request)}
      ${row("Rate applied", esc(request.rate_applied === "solo" ? "Solo traveller" : "Group (2+)"))}
      ${row("Name", esc(request.full_name))}
      ${row("Email", esc(request.email))}
      ${row("Phone", esc(request.phone))}
      ${row("Country", esc(request.country))}
      ${row("Add-ons", addOns.length ? addOns.map(esc).join("<br>") : "None selected")}
      ${row("Accommodation help", esc(accommodationSummary(request)))}
      ${row("Accommodation notes", request.accommodation_notes ? multiline(request.accommodation_notes) : "")}
      ${row("Special requests", request.special_requests ? multiline(request.special_requests) : "")}
      ${row("Dietary requirements", request.dietary_requirements ? multiline(request.dietary_requirements) : "")}
      ${row("Other information", request.other_info ? multiline(request.other_info) : "")}
    </table>
    <p style="text-align:center"><a class="button" href="${esc(link)}">Open request</a></p>
    <p style="font-size:13px;color:#5b6648">Sign-in is required. The request is not confirmed until the team has agreed the arrangements and verified payment.</p>`
  return {
    subject: `New booking request ${request.reference} – ${request.package_title}`,
    html: shell("New booking request", body),
  }
}

const STATUS_SUBJECTS = {
  quotation_sent: "Your itinerary and quotation",
  awaiting_customer_response: "We need a little more information",
  awaiting_payment: "Next step: payment for your booking",
  confirmed: "Your booking is confirmed",
  cancelled: "Your booking request has been cancelled",
}

function customerUpdate(request, message) {
  const subject = `${STATUS_SUBJECTS[request.status] || "An update on your booking request"} – ${request.reference}`
  const body = `
    <p>Hi ${esc(request.full_name.split(" ")[0])},</p>
    <p>${multiline(message)}</p>
    <table class="details">
      ${row("Reference", `<strong>${esc(request.reference)}</strong>`)}
      ${row("Package", esc(request.package_title))}
      ${row("Dates", `${esc(formatDate(request.start_date))} to ${esc(formatDate(request.end_date))}`)}
      ${row("Status", esc(STATUSES[request.status] || request.status))}
    </table>
    <p>Reply to this email or call ${SUPPORT_PHONE} if you have any questions.</p>`
  return { subject, html: shell("Update on your booking request", body) }
}

module.exports = { customerAcknowledgement, adminNotification, customerUpdate, esc, formatDate, naira, SUPPORT_EMAIL }
