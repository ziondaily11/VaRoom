# Host verification

Airbnb and Event Venue hosts earn VaRoom's marks (`client/components/ui/VerifiedMarks.tsx`) in three steps, one PR each:

- **The seal** after the host's name (`profiles.verified`) is given after step 1. Later steps add requirements without taking it away (decided 2026-11-29).
- **The roof mark** on a listing means VaRoom checked the host may list that space. It requires `host.verified && listing.rights_verified`, set in step 2 (decided 2026-11-29: option A). It used to mean only "the host is verified".

| Step | Checks | Status |
| --- | --- | --- |
| 1. Who the host is | Person: legal name, government ID (front, and back unless a passport), and a selfie holding it. Business: also the business name, certificate of registration and KRA PIN certificate. | PR #800, merged |
| 2. The right to list | Per listing. Owner: title deed, certificate of lease or sale agreement, plus a recent utility bill for the address (required). Tenant or manager: lease or management agreement, plus the owner's consent. Event Venue: also the county business permit (required). | PR #801, merged |
| 3. Clean record | Upheld reports, low reviews and a restricted account pause the marks automatically. | This PR |

## Step 1
- **Who:** unverified hosts whose niches include `airbnb` or `venue`. Other hosts see nothing yet.
- **Ways in:** two places, both opening `/get-verified`:
  - the pill after the host's own name on `/profile` ("Get verified", then "In review", or "Fix and resend" after a rejection)
  - a row in Host Home's "Needs your attention" card (desktop rail)
- **Page:** `/get-verified`, inside the host shell. The host gives person or business, the name on the ID and the ID type, adds the files (selfie by live camera, with a photo fallback) and agrees to the check.
- **Files:** private R2 objects under `host-verifications/<env>/<host>/<file>/`.
  - Each file is reserved with a 10-minute upload link.
  - When the application is sent, each file is checked (size, type, content) and copied out of the link's reach.
  - The hourly job "Verification files" deletes unsent files after a day, every file 90 days after the decision, and any object with no row.
- **Database:** migration `000103` adds `host_verifications`, `host_verification_files` (server only) and the trigger `profiles_guard_verified`. The trigger ignores any change to `profiles.verified` by a signed-in user.

## Step 2
- **Who:** verified hosts, for each of their published Airbnb and Event Venue listings.
- **Ways in:**
  - The pill reads "Verify your spaces" after the seal.
  - The Host Home row reads "Show you can list N spaces".
  - `/get-verified` becomes the hub: each listing appears with its status (Not sent, In review, Fix and resend, Verified) and an "Add proof" form (I own it, or I rent or manage it).
- **Address check:** the check stores the listing's address when it is sent. Approval is refused if the address has changed since. Changing a listing's address (`location_text`, `formatted_address` or `place_id`) clears `rights_verified`.
- **Database:** migration `000104` makes these changes:
  - adds `listing_rights_checks`
  - adds `host_verification_files.rights_check_id` and five new file kinds
  - adds `listings.rights_verified`
  - adds the trigger `listings_guard_rights_verified`: the server sets the flag, signed-in users can't, and an address change clears it
- **Reads:** every query that draws the roof reads `rights_verified`: listing page, booking pages, Discover, Client Home, Marketplace, profiles, saved listings.

## Step 3
- **Who:** verified hosts (and hosts already paused). A **hold** pauses their marks: `profiles.verified` is false while any hold lasts, so the seal and every roof mark hide everywhere at once. When the last hold ends, `verified` is true again.
- **What starts a hold** (`server/lib/verificationHolds.js`), decided 2026-11-29:

| Cause | Started by | Lasts |
| --- | --- | --- |
| `scam_report` | An admin upholds (acts on) a listing report "fraudulent" or a chat report "Spam or scam" | Until an admin lifts it |
| `report` | An admin upholds any other report | 90 days (the hourly job "Verification holds" ends it) |
| `rating` | 3 or more published reviews averaging below 4.0 (checked after a new review and when an admin hides or restores one) | Until the average is 4.0 or higher |
| `account` | The account is suspended or disabled (`enforcement.applyAction`) | Until it is restored |

- **Host:** a notification when a hold starts and when the marks come back. The pill reads "Verification paused", the Host Home row "Your verified marks are paused", and `/get-verified` lists each reason and when it ends, with a link to Support. A paused host cannot apply again or send proof.
- **Admin:** removing or giving the seal by hand ends the host's holds without restoring anything.
- **Reports:** Host Home's report button now sends to `/api/listing-reports` like Client Home. It used to write to a hand-made `reports` table that no admin page read.
- **Database:** migration `000105` adds `verification_holds` (server only, one active hold per host, cause and source) and drops the orphan `reports` table (0 rows).

## Admin
- The Verifications section (People) has three tabs: "Who they are" and "Right to list", each split into Waiting, Approved and Sent back, and "Clean record" (Paused now, Ended), where a super admin can lift a pause with a reason.
- Admins open each file (every opening is recorded), then choose Approve or Send back to fix. A send-back's reason goes to the host.
- Only super admins decide. The Overview and the menu count both queues.

## Legal
The Privacy Policy section "Host Verification" and a paragraph in the Terms cover all three steps.
