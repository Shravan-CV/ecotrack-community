# EcoTrack 4.0 — Setup and deployment guide

EcoTrack 4.0 is a responsive website and installable Android Progressive Web App (PWA). It includes a registration-first interface, Supabase email/password authentication, People and restricted Owner roles, pollution reporting, photo upload, GPS capture, report tracking, a hotspot map, an authority directory, Owner invitation generation, user management, CSV export and a prevention guide.

## Important: what is and is not preconfigured

The source package is built, but it is **not connected to your Supabase project** and is not a live public website yet. Real accounts, shared reports and Owner permissions become active only after you configure Supabase and deploy the files over HTTPS. The app deliberately does not create fake demo accounts or pretend registration succeeded while the backend is missing.

## A. Create and configure Supabase

1. Open <https://supabase.com/> and create a new project. Save the project password securely.
2. In the Supabase project, open **SQL Editor**.
3. **For a new EcoTrack database only:** open `supabase_setup.sql`, copy all its contents and run it. **For your existing EcoTrack project:** run `owner_invites_permanent_migration.sql` instead. Do not rerun the complete setup file just to update invitations.
4. Open **Project Settings → API** (or the API keys page). Copy the **Project URL** and the **publishable/anon public key**.
5. Open `config.js` in a text editor. Replace `https://YOUR-PROJECT-REF.supabase.co` and `YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY` with your real values. Do not add a service-role or secret key.
6. In Supabase **Authentication → URL Configuration**, set the production website URL as the Site URL. Add your deployed HTTPS domain to Redirect URLs.
7. In **Authentication → Providers → Email**, keep email/password enabled. Configure email confirmation according to your needs. For a public app, keep email verification enabled.

## B. Create the first Owner account

1. Deploy the app as described below, then open it and register your own trusted account as **People**.
2. Verify your email and sign in once. This creates your profile row.
3. Return to Supabase → SQL Editor. At the bottom of `supabase_setup.sql`, copy the one-time bootstrap `UPDATE` statement, replace `YOUR-OWNER-EMAIL@example.com` with your exact account email, remove the comment markers and run it once.
4. Sign out and sign in again. Your account should now show the Owner dashboard.
5. Open **Owner invitations** and generate a permanent single-use code. It remains valid until it is redeemed once or an Owner deletes it; it has no automatic expiry. The code remains visible in the Owner dashboard and can be copied again.

Do not make every user an Owner. Never share your Supabase secret/service-role key.

## C. Deploy the website

1. Extract the ZIP file.
2. Configure `config.js` before uploading.
3. Deploy the complete `ecotrack4` folder to a static host that provides HTTPS, such as Netlify, Cloudflare Pages or GitHub Pages.
4. Set the deployed domain in Supabase Authentication URL Configuration.
5. Open the HTTPS website, register a test People account, verify the email, sign in, submit a report and test the map.
6. On Android, open the HTTPS site in Chrome → three-dot menu → **Install app** or **Add to Home screen**.

## D. Role and feature behaviour

- New registrations are always created as People in the database. A browser cannot grant itself Owner privileges.
- Owner registration requires a single-use invitation code. It remains active indefinitely until redeemed once or manually deleted by an Owner. If email verification prevents an immediate session, sign in after verification and enter the code in the Owner invitation field on the login screen.
- People can submit, view community reports, edit their own reports and delete their own reports. They cannot change cleanup status or manage authority contacts.
- Owners can manage all reports, update cleanup status, add authority contacts, generate invitations and revoke another Owner's role. The database enforces these permissions with Row Level Security and server-side functions.
- Report photographs are stored in a public-read storage bucket. Do not upload personal, confidential or sensitive images.
- GPS is optional. The map displays only reports that include valid coordinates.
- Authority records are initially empty. Owners must add accurate department phone numbers, email addresses, websites and service areas from verified official sources. EcoTrack does not automatically know which department is responsible for a location.
- The email action opens the user's email application with a subject line. The user reviews and sends the message; the app does not silently email a municipality.
- A photograph documents visible waste; it cannot scientifically confirm microplastics. Microplastic identification requires suitable laboratory analysis.

## E. Test checklist

- [ ] First visit opens the Register tab.
- [ ] People registration works with a real email and password.
- [ ] Email verification and subsequent login work.
- [ ] Invalid Owner invitation is rejected.
- [ ] Valid invitation is redeemed once and grants Owner access.
- [ ] People cannot see Owner-only navigation or perform Owner actions through the database API.
- [ ] People can submit a report with a photo and GPS coordinates.
- [ ] Reports are visible across signed-in accounts.
- [ ] People can edit/delete their own reports only.
- [ ] Owner can update status and manage all reports.
- [ ] Map pins appear for reports with coordinates.
- [ ] Authority phone/email/website links work after records are added.
- [ ] CSV export downloads.
- [ ] Android PWA installation works on the deployed HTTPS domain.

## Troubleshooting

- **Registration/login says setup required:** `config.js` still contains placeholders or has an incorrect URL/key.
- **Email confirmation link fails:** add the exact HTTPS domain and redirect path to Supabase Authentication URL Configuration.
- **Profile not found after registration:** confirm that the SQL trigger `on_auth_user_created_ecotrack` exists and that the SQL setup completed without errors.
- **Owner code rejected:** confirm the code has not already been used or deleted and that you are signed in with the account intended to become Owner.
- **Map is blank:** check internet access and allow the browser to load Leaflet and OpenStreetMap tiles.
- **GPS fails:** use HTTPS, allow location permission and enable device location services.

## Technology

HTML, CSS and JavaScript; Supabase Auth, PostgreSQL, Row Level Security and Storage; Leaflet + OpenStreetMap; PWA manifest and service worker.


## V2 — Enhanced reporter and report management

For an existing EcoTrack installation, open the repository file `ecotrack_v2_migration.sql`, copy the complete contents, and run it once in Supabase → SQL Editor. It adds review status, authority assignment, resolution notes, after-action evidence, observation timestamps, report activity history and report comments. Existing report rows are preserved; old observation times are backfilled from the original creation timestamp.

The updated reporter supports expanded pollution categories, required structured observations, GPS coordinate validation, optional observation date/time, image preview and browser-side image resizing before upload. The tracker supports searching and filtering, detailed report evidence, status/review display, activity history and discussion. Owners can verify or reject reports, assign an authority, update cleanup status, add a resolution note and upload after-action evidence. Reporters can edit and delete their own reports. Database row-level security protects Owner-only fields and restricts discussion/history to the report owner and Owners.

**Upgrade order:** (1) run `ecotrack_v2_migration.sql` in the existing Supabase project; (2) deploy the latest GitHub Pages code; (3) sign out and sign back in; (4) test a People report and Owner verification/assignment. Do not rerun `supabase_setup.sql` on an existing database for this upgrade. The app detects whether the V2 migration is installed and displays a setup notice until the new columns are available.

The workflow migration does not configure an actual municipal integration or send external notifications. An Owner must add and verify authority contact information in the authority directory. Comments are in-app updates, not email or SMS alerts.
