// Wires the tourism router to the real services. Mounted from app.js with:
//   app.use("/api", require("./tourism"))
//
// Environment:
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   required (the tables have RLS on, so the anon key cannot write)
//   SUPABASE_ANON_KEY                          required for admin sign-in
//   POSTMARK_SERVER_TOKEN, EMAIL_FROM          as for the other booking emails
//   TOURISM_NOTIFY_EMAIL                       where new-request alerts go (falls back to ADMIN_EMAIL)
//   TOURISM_ADMIN_EMAILS                       comma-separated emails allowed into the admin pages;
//                                              each must also exist as a Supabase Auth user
//   FRONTEND_URL                               used for the admin link in alert emails

const { createClient } = require("@supabase/supabase-js")
const { createClient: createSanityClient } = require("@sanity/client")
const postmark = require("postmark")

const { createTourismRouter } = require("./routes")

const supabaseUrl = process.env.SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const anonKey = process.env.SUPABASE_ANON_KEY
const noSession = { auth: { persistSession: false, autoRefreshToken: false } }

if (!serviceKey) {
  console.error("Tourism: SUPABASE_SERVICE_ROLE_KEY is not set. Booking requests cannot be saved while RLS is on.")
}

const supabase = createClient(supabaseUrl, serviceKey || anonKey, noSession)
const authClient = anonKey ? createClient(supabaseUrl, anonKey, noSession) : null

const sanity = createSanityClient({
  projectId: "252rx5c8",
  dataset: "production",
  apiVersion: "2023-05-03",
  useCdn: false,
})

const postmarkClient = new postmark.ServerClient(process.env.POSTMARK_SERVER_TOKEN)
const mail = {
  async send({ to, subject, html }) {
    await postmarkClient.sendEmail({
      From: process.env.EMAIL_FROM || "bookings@experienceplateau.com",
      To: to,
      Subject: subject,
      HtmlBody: html,
      MessageStream: "outbound",
    })
  },
}

module.exports = createTourismRouter({
  supabase,
  authClient,
  sanity,
  mail,
  adminEmails: (process.env.TOURISM_ADMIN_EMAILS || process.env.ADMIN_EMAIL || "").split(","),
  notifyEmail: process.env.TOURISM_NOTIFY_EMAIL || process.env.ADMIN_EMAIL || "bookings@experienceplateau.com",
})
