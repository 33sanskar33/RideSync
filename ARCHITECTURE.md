# RideSync Architecture

RideSync is a mobile-first Progressive Web App (PWA) for group motorcycle rides. It pairs a React + TypeScript single-page application hosted on Vercel with a Supabase backend (Auth, Postgres with Row Level Security, Realtime subscriptions, and Deno Edge Functions) and MapTiler + Leaflet for interactive live mapping.

## High-Level System Architecture

```mermaid
flowchart LR
  subgraph Client["Rider Device (PWA / Browser)"]
    UI["React 18 + Vite SPA"]
    SW["Service Worker (public/sw.js)"]
    GPS["Browser Geolocation API"]
  end

  subgraph Map["Map Tiles"]
    MT["MapTiler Streets v2"]
  end

  subgraph Supabase["Supabase Backend"]
    Auth["Supabase Auth (JWT)"]
    DB["Postgres + RLS + Triggers"]
    RT["Supabase Realtime"]
    EF1["Edge Fn: get-vapid-public-key"]
    EF2["Edge Fn: send-sos-push"]
    EF3["Edge Fn: delete-account"]
  end

  subgraph Push["Web Push"]
    WP["Browser Push Service (VAPID)"]
  end

  UI --> Auth
  UI --> DB
  UI <--> RT
  UI --> MT
  GPS --> UI
  UI --> EF1
  UI --> EF2
  UI --> EF3
  EF2 --> WP
  WP --> SW
  SW --> UI
```

## Frontend Structure

- **Routing ([`src/App.tsx`](src/App.tsx)):** Lazy-loaded routes with [`ProtectedRoute`](src/components/ProtectedRoute.tsx) guarding dashboard views (`/dashboard`, `/dashboard/profile`, `/dashboard/settings`, `/dashboard/statistics`, `/dashboard/history`).
- **Live Ride Room ([`src/pages/RoomDetailsPage.tsx`](src/pages/RoomDetailsPage.tsx)):**
  - **Map ([`src/components/RideLiveMap.tsx`](src/components/RideLiveMap.tsx)):** Renders MapTiler tiles via Leaflet, groups nearby riders within `20m` into cluster markers, highlights the ride leader, and draws destination routes.
  - **Group Chat ([`src/components/RideGroupChat.tsx`](src/components/RideGroupChat.tsx)):** Real-time room messaging backed by `public.ride_messages`.
  - **Completion Summary ([`src/components/RoomCompletionSummary.tsx`](src/components/RoomCompletionSummary.tsx)):** Displays ride duration and per-rider distance after a ride ends.
- **PWA & Offline Support ([`public/sw.js`](public/sw.js), [`public/manifest.webmanifest`](public/manifest.webmanifest)):** Caches the app shell for fast startup and handles incoming Web Push SOS notifications with click-to-open room routing.

## Database & Security Model

All tables enforce Row Level Security (RLS) with least-privilege role grants (`anon` has no direct table access):

| Table | Purpose | Key Security Controls |
| --- | --- | --- |
| `public.ride_rooms` | Ride room state (`waiting`, `active`, `paused`, `ended`), timer, and leader (`created_by`) | Only `created_by` can update room state; members/leader can `SELECT` |
| `public.ride_members` | Rider membership per room | Unique `(room_id, user_id)` and `(room_id, rider_name)` |
| `public.ride_locations` | Live coordinates & cumulative `distance_meters` | Riders can only insert/update their own row; trigger `private.track_ride_location_distance()` computes Haversine distance server-side and filters GPS drift/teleports |
| `public.ride_messages` | In-ride group chat | Column-level `INSERT` grant; `user_id = auth.uid()` and active membership check |
| `public.ride_sos_alerts` | Emergency SOS alerts (`pending` → `acknowledged` → `resolved`) | Trigger `enforce_ride_sos_alert_update()` enforces immutable alert details and valid status transitions |
| `public.ride_push_subscriptions` | Browser Web Push endpoints/keys per user | Users can only read/write their own subscriptions |
| `public.ride_sos_push_dispatches` | One-shot dispatch lock per SOS alert | `service_role` insert only; prevents duplicate push notifications |
| `private.ride_room_join_attempts` | Per-user failed room-code attempt counter | No client access; managed by `private.join_ride_room_by_code_impl` |

### Rate-Limited Room Joining

Clients join rooms by calling the `SECURITY DEFINER` RPC `public.join_ride_room_by_code(requested_room_code, requested_rider_name)` (with `SET search_path TO 'pg_catalog'`). It delegates to `private.join_ride_room_by_code_impl`, which acquires a per-user advisory transaction lock (`pg_advisory_xact_lock`) and blocks further attempts for 15 minutes after 10 failed room-code guesses.

## Edge Functions (`supabase/functions/`)

1. **`get-vapid-public-key`:** Returns the public VAPID key so the browser can subscribe to Web Push notifications.
2. **`send-sos-push`:** Verifies the caller's JWT, confirms the SOS alert belongs to the caller and is `pending` in an `active`/`paused` room, acquires the one-shot lock in `ride_sos_push_dispatches`, and sends high-urgency Web Push payloads to other room members (automatically pruning `404`/`410` expired subscriptions).
3. **`delete-account`:** Verifies the caller's JWT, requires explicit `"DELETE"` confirmation **and** current-password re-authentication via `signInWithPassword`, closes rooms created by the user (preserving group history without creator identity), clears SOS actor references, and deletes the `auth.users` record (cascading personal data).
