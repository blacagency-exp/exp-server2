// Tourism package pricing. Mirrors the rules in the Experience Plateau PRD (section 4.1):
//   1 traveller          -> days x solo rate
//   2+ travellers        -> days x travellers x group rate (per person, per day)
// Accommodation and add-ons are never part of this estimate.

const DEFAULT_RATES = Object.freeze({
  soloRatePerDay: 120000,
  groupRatePerPersonPerDay: 100000,
})

function calculateEstimate({ days, travellers, rates = DEFAULT_RATES }) {
  if (!Number.isInteger(days) || days < 1) throw new RangeError("days must be a whole number of at least 1")
  if (!Number.isInteger(travellers) || travellers < 1) {
    throw new RangeError("travellers must be a whole number of at least 1")
  }

  if (travellers === 1) {
    return { total: days * rates.soloRatePerDay, rate: "solo", perPersonPerDay: rates.soloRatePerDay }
  }
  return {
    total: days * travellers * rates.groupRatePerPersonPerDay,
    rate: "group",
    perPersonPerDay: rates.groupRatePerPersonPerDay,
  }
}

module.exports = { DEFAULT_RATES, calculateEstimate }
