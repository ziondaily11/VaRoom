# Host verification

The "Verified by VaRoom" seal (`profiles.verified`, drawn by `client/components/ui/VerifiedMarks.tsx`) is earned in three steps, one PR each. Decided 2026-11-29: the seal is given after step 1; later steps add requirements without taking it away.

| Step | Checks | Status |
| --- | --- | --- |
| 1. Who the host is | Person: legal name, government ID (front, back unless passport), selfie holding it. Business: also the business name, certificate of registration and KRA PIN certificate. | This PR |
| 2. The right to list | Airbnb: title or lease plus the owner's consent to short-let. Event Venue: business registration and county permit, or a lease. Per listing. | Planned |
| 3. Clean record | Upheld reports and reviews suspend or remove the seal automatically. | Planned |

## Step 1

- **Who:** unverified hosts whose niches include `airbnb` or `venue`. Others see nothing yet.
- **Ways in:** the "Get verified" pill after the host's own name on `/profile`, and a row in Host Home's "Needs your attention" card (desktop rail). Both open `/get-verified`. The pill reads "In review" while waiting and "Fix and resend" after a rejection.
- **Page:** `/get-verified`, inside the host shell. Person or business, the name on the ID, ID type, the files (selfie by live camera, with a photo fallback), consent.
- **Files:** private R2 objects under `host-verifications/<env>/<host>/<file>/`. Each is reserved with a 10-minute upload link, then checked (size, type, content) and copied out of the link's reach when the application is sent. The hourly job "Verification files" deletes unsent files after a day, every file 90 days after the decision, and any object without a row.
- **Admin:** Verifications section (People). Open each file (recorded), then Approve (sets the seal, notifies the host) or Send back to fix (the reason is sent to the host). Super admins decide; the overview and menu show how many are waiting.
- **Database:** migration `000103`: `host_verifications`, `host_verification_files` (server only), and the trigger `profiles_guard_verified`, which ignores any change to `profiles.verified` by a signed-in user (before it, a host could set their own seal).
- **Legal:** Privacy Policy section "Host Verification"; a paragraph in the Terms.
