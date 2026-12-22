// The server only needs to know which packages exist, how many days each runs for, and the
// current rates. Content (itineraries, photos, copy) lives in Sanity and the website.
//
// Merge rule (kept identical on the website): the built-in packages below are the defaults.
// A Sanity `tourPackage` document with the same slug overrides one, `active: false` switches it
// off, and a new slug adds a package. If Sanity cannot be reached the defaults still work.

const { DEFAULT_RATES } = require("./pricing")

const DEFAULT_PACKAGES = [
  { slug: "one-day-jos-experience", title: "One-Day Jos Experience", days: 1 },
  { slug: "two-day-plateau-adventure", title: "Two-Day Plateau Adventure", days: 2 },
  { slug: "three-day-plateau-discovery", title: "Three-Day Plateau Discovery", days: 3 },
  { slug: "five-day-plateau-explorer", title: "Five-Day Plateau Explorer", days: 5 },
  { slug: "seven-day-plateau-grand-tour", title: "Seven-Day Plateau Grand Tour", days: 7 },
]

// Keys the booking form can send. Labels are only used in emails and the admin view.
const ADD_ONS = Object.freeze({
  photography: "Professional photography session",
  "private-suv": "Private SUV transportation",
  "premium-picnic": "Premium picnic experience",
  "spa-wellness": "Spa and wellness session",
  "horse-riding-polo": "Horse riding and polo experience",
  "private-cultural-dinner": "Private cultural dinner",
  "extended-waterfall": "Extended waterfall excursion",
  "additional-nights": "Additional nights and customised sightseeing",
  "airport-transfers": "Airport and terminal transfers",
})

const ACCOMMODATION_CATEGORIES = Object.freeze({
  budget: "Budget",
  "mid-range": "Mid-range",
  premium: "Premium",
  luxury: "Luxury",
})

const STATUSES = Object.freeze({
  new_request: "New Request",
  under_review: "Under Review",
  awaiting_customer_response: "Awaiting Customer Response",
  quotation_sent: "Quotation Sent",
  awaiting_payment: "Awaiting Payment",
  confirmed: "Confirmed",
  cancelled: "Cancelled",
})

const PACKAGES_QUERY = `*[_type == "tourPackage"]{ "slug": slug.current, title, days, active }`
const SETTINGS_QUERY = `*[_type == "tourismSettings"][0]{ soloRatePerDay, groupRatePerPersonPerDay }`

const isPositiveInt = (n) => Number.isInteger(n) && n > 0
const isPositiveNumber = (n) => typeof n === "number" && Number.isFinite(n) && n > 0

function mergePackages(sanityDocs) {
  const bySlug = new Map(DEFAULT_PACKAGES.map((p) => [p.slug, { ...p, active: true }]))
  for (const doc of sanityDocs || []) {
    if (!doc || typeof doc.slug !== "string" || !doc.slug) continue
    const base = bySlug.get(doc.slug) || {}
    bySlug.set(doc.slug, {
      slug: doc.slug,
      title: doc.title || base.title,
      days: isPositiveInt(doc.days) ? doc.days : base.days,
      active: doc.active !== false,
    })
  }
  return [...bySlug.values()].filter((p) => p.active && p.title && isPositiveInt(p.days))
}

function mergeRates(settings) {
  return {
    soloRatePerDay: isPositiveNumber(settings?.soloRatePerDay) ? settings.soloRatePerDay : DEFAULT_RATES.soloRatePerDay,
    groupRatePerPersonPerDay: isPositiveNumber(settings?.groupRatePerPersonPerDay)
      ? settings.groupRatePerPersonPerDay
      : DEFAULT_RATES.groupRatePerPersonPerDay,
  }
}

async function loadCatalog(sanity) {
  let docs = []
  let settings = null
  if (sanity) {
    try {
      ;[docs, settings] = await Promise.all([sanity.fetch(PACKAGES_QUERY), sanity.fetch(SETTINGS_QUERY)])
    } catch (error) {
      console.error("Tourism catalog: Sanity unavailable, using built-in defaults:", error.message)
    }
  }
  const packages = mergePackages(docs)
  return { packages, bySlug: new Map(packages.map((p) => [p.slug, p])), rates: mergeRates(settings) }
}

module.exports = {
  DEFAULT_PACKAGES,
  ADD_ONS,
  ACCOMMODATION_CATEGORIES,
  STATUSES,
  mergePackages,
  mergeRates,
  loadCatalog,
}
