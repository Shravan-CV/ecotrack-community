ECOTRACK 4.0 — COMMUNITY ENVIRONMENTAL ACTION PLATFORM

START HERE: SETUP_GUIDE.md

Files:
- index.html             Main registration/login and application interface
- styles.css             Responsive modern UI
- app.js                 Authentication, reports, map, authority and admin workflows
- config.js              Supabase URL and public anon/publishable key (configure this)
- supabase_setup.sql     Database schema, Row Level Security, Owner invitation functions
- manifest.webmanifest   Android PWA manifest
- sw.js                  App-shell service worker
- assets/icon.svg        EcoTrack app icon

The app is not connected to a live backend until you configure config.js and run
supabase_setup.sql in your own Supabase project. Do not put a service-role/secret
key in config.js. Deploy over HTTPS to enable Android installation.
