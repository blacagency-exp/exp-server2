// Server-side validation for a tourism booking request. Never trusts anything the browser says
// about price or dates: the end date and the estimate are derived here.

const { ADD_ONS, ACCOMMODATION_CATEGORIES } = require("./catalog")
const { calculateEstimate } = require("./pricing")

const MAX_TRAVELLERS = 50
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const PHONE_RE = /^[0-9+()\-.\s]{7,25}$/
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function todayInLagos(now = new Date()) {
  // en-CA formats as YYYY-MM-DD
  return now.toLocaleDateString("en-CA", { timeZone: "Africa/Lagos" })
}

function parseIsoDate(value) {
  if (typeof value !== "string" || !ISO_DATE_RE.test(value)) return null
  const date = new Date(`${value}T00:00:00Z`)
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null
  return date
}

function addDays(isoDate, days) {
  const date = parseIsoDate(isoDate)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

const text = (value) => (typeof value === "string" ? value.trim() : "")
const toInt = (value) => (typeof value === "number" ? value : Number(String(value ?? "").trim() || NaN))

function validateBookingRequest(body, catalog, now = new Date()) {
  const errors = {}
  const input = body && typeof body === "object" ? body : {}

  const fullName = text(input.fullName)
  if (fullName.length < 2 || fullName.length > 120) errors.fullName = "Enter your full name."

  const email = text(input.email).toLowerCase()
  if (!EMAIL_RE.test(email) || email.length > 200) errors.email = "Enter a valid email address."

  const phone = text(input.phone)
  if (!PHONE_RE.test(phone)) errors.phone = "Enter a valid phone number, including the country code if outside Nigeria."

  const country = text(input.country)
  if (country.length < 2 || country.length > 80) errors.country = "Enter your country of residence."

  const pkg = catalog.bySlug.get(text(input.packageSlug))
  if (!pkg) errors.packageSlug = "Choose one of the available tour packages."

  const startDate = text(input.startDate)
  const start = parseIsoDate(startDate)
  if (!start) {
    errors.startDate = "Choose your preferred start date."
  } else if (startDate < todayInLagos(now)) {
    errors.startDate = "The start date cannot be in the past."
  } else if (start.getTime() - now.getTime() > 1000 * 60 * 60 * 24 * 730) {
    errors.startDate = "Choose a date within the next two years."
  }

  const adults = toInt(input.adults)
  if (!Number.isInteger(adults) || adults < 1 || adults > MAX_TRAVELLERS) {
    errors.adults = "At least one adult traveller is required."
  }
  const children = input.children === undefined || input.children === "" ? 0 : toInt(input.children)
  if (!Number.isInteger(children) || children < 0 || children > MAX_TRAVELLERS) {
    errors.children = "Enter the number of children, or 0."
  }
  if (!errors.adults && !errors.children && adults + children > MAX_TRAVELLERS) {
    errors.adults = `For groups above ${MAX_TRAVELLERS} travellers, please contact us directly.`
  }

  const addOns = Array.isArray(input.addOns) ? [...new Set(input.addOns.map(text))] : []
  if (addOns.some((key) => !Object.hasOwn(ADD_ONS, key))) errors.addOns = "One of the selected add-ons is not recognised."

  const accommodationNeeded = input.accommodationNeeded === true
  let accommodation = { needed: false, category: null, roomType: null, rooms: null, notes: null }
  if (accommodationNeeded) {
    const category = text(input.accommodationCategory)
    if (!Object.hasOwn(ACCOMMODATION_CATEGORIES, category)) errors.accommodationCategory = "Choose a hotel category."
    const rooms = toInt(input.accommodationRooms)
    if (!Number.isInteger(rooms) || rooms < 1 || rooms > 25) errors.accommodationRooms = "Enter the number of rooms (1 to 25)."
    const roomType = text(input.accommodationRoomType)
    const notes = text(input.accommodationNotes)
    if (roomType.length > 80) errors.accommodationRoomType = "Keep the room type under 80 characters."
    if (notes.length > 1000) errors.accommodationNotes = "Keep this under 1,000 characters."
    accommodation = { needed: true, category, roomType: roomType || null, rooms, notes: notes || null }
  }

  const longText = (key, label) => {
    const value = text(input[key])
    if (value.length > 2000) errors[key] = `${label} must be under 2,000 characters.`
    return value || null
  }
  const specialRequests = longText("specialRequests", "Special requests")
  const dietaryRequirements = longText("dietaryRequirements", "Dietary requirements")
  const otherInfo = longText("otherInfo", "Additional information")

  if (Object.keys(errors).length > 0) return { ok: false, errors }

  const travellers = adults + children
  const estimate = calculateEstimate({ days: pkg.days, travellers, rates: catalog.rates })

  return {
    ok: true,
    value: {
      fullName,
      email,
      phone,
      country,
      package: pkg,
      startDate,
      endDate: addDays(startDate, pkg.days - 1),
      adults,
      children,
      travellers,
      addOns,
      accommodation,
      specialRequests,
      dietaryRequirements,
      otherInfo,
      estimate,
    },
  }
}

module.exports = { validateBookingRequest, todayInLagos, addDays, MAX_TRAVELLERS }
