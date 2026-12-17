# Prompt for the destination project's coding assistant

Implement a floating help-desk robot in this application using the existing vendor Task Manager integration described below. Inspect this repository first. Use its authenticated application shell, API client, backend, role checks, migrations, cache and test conventions. Adapt the FAQs and navigation links to features that actually exist in this application.

## Connection and credentials

The browser calls this application's authenticated backend. The backend calls Task Manager. Configure the following in the destination backend's environment or secret store and document the variable names in its example environment file.

```dotenv
TASK_MANAGER_API_URL=https://tasks.example.test/api
TASK_MANAGER_API_KEY=<destination site's integration key>
TASK_MANAGER_VERIFY_SSL=true
TASK_MANAGER_CA_BUNDLE=
```

The URL above is an example. Obtain the actual integration base URL and a key provisioned for the destination site from the Task Manager administrator. Append each upstream path below to that base, preserving any base path such as `/api`. Send `X-Api-Key` and `Accept: application/json` from the backend. Keep production TLS verification enabled. The optional CA bundle is a server-side certificate file path. Keep the key out of frontend variables, source control, logs and chat. In the reference Next.js app, `NEXT_PUBLIC_API_URL` points to the application's own API.

## API contract

Expose these authenticated local routes or their equivalents. The reference local prefix is `/api/v1/help-desk`.

| Local method and suffix | Backend action |
| --- | --- |
| GET /meta | GET /integration/meta for task_types and priorities |
| GET /requests | GET /integration/requests for the site's shared request list |
| GET /requests/{id} | GET /integration/requests/{id} for status, progress and task number when assigned |
| POST /requests | POST /integration/requests with validated fields and attachments. Return 201 on success |
| GET /announcements | GET /integration/announcements. Read data.site_id and data.items and add the current user's is_read flag to each item |
| POST /announcements/{id}/read | Verify the ID exists in the site's feed, then record the read locally and idempotently for this user, site and announcement |

Require help-desk read permission for reads and marking announcements read. Require create permission for submission and rate-limit it to 10 per minute as in the reference. The integration key scopes the ticket list to the site. Label it “Site tickets” so readers know whose tickets they can see. If the app serves several sites, scope credentials and cached data to the active site.

Collect required title (max 255), description (max 10,000) and task_type (max 50). Accept optional priority (max 20), requester_phone (max 50, Sri Lankan phone validation in the reference) and page_url (max 500). Derive requester_name and requester_email from the signed-in user on the backend. The reference app appends the user's branch code in parentheses when present. Accept at most five JPEG, PNG, GIF, WebP or PDF attachments, up to 10 MiB each. Validate on the server. Forward uploads as repeated multipart files[] parts with their filenames.

Read upstream data and message. Return the local success, message and data envelope. Preserve field errors for 422 and return 404 for missing requests. Return 503 if integration settings are missing and a friendly 502 for connection or upstream authentication failures. Use a 3-second connection timeout, 5-second read timeout and 20-second submission timeout. Cache successful metadata for 600 seconds, lists for 60 seconds and announcement feeds for 30 seconds. Invalidate the ticket list after successful creation. Apply personal read flags after retrieving the shared feed.

## Robot interaction

Mount the companion in the signed-in shell. Load the animated mascot client-side. The reference mascot is built from Three.js primitives. Its chat uses local keyword matching and a guided ticket form and needs no AI provider key. Offer FAQ help, ticket submission, ticket tracking and announcements. Load metadata and tickets when the chat first opens. For a ticket, collect title, description, type, priority, optional phone and files, then show a confirmation before posting. Include the relevant page location. Show the returned request ID and refresh the list. Display request status (Pending, Accepted or Rejected), progress, rejection reason and linked task number when supplied. Poll announcements once per minute for authorized users.

## Reference files in the HP project

| File | What to reuse or adapt |
| --- | --- |
| frontend/src/components/app-shell.tsx | Dashboard mount point |
| frontend/src/components/helpdesk-robot-companion.tsx | Chat flow, FAQ matching, permissions, ticket upload and announcements |
| frontend/src/components/robot-3d/RobotMascot.jsx and RobotMascot.d.ts | Runtime mascot and typed interface. Bring the three dependency for this renderer |
| frontend/src/lib/api.ts | Authenticated browser API client and multipart submission |
| frontend/src/app/dashboard/help-desk/page.tsx | Full-page ticket interface |
| backend/routes/api.php | Local routes, permissions and throttling |
| backend/app/Http/Controllers/Api/V1/HelpDeskController.php | Validation, identity, upstream calls, cache and response mapping |
| backend/config/services.php and backend/.env.example | Server configuration mapping and example settings |
| backend/database/migrations/2026_12_14_000001_create_announcement_reads_table.php | Per-user announcement receipts |
| backend/tests/Feature/HelpDeskTest.php | API contract examples with a fake Task Manager |

If the HP files are unavailable, use the contract above to implement equivalent behavior in this repository. Verify with a mocked upstream that a read-only user can view tickets, a creator can submit an attachment, validation errors reach the form and two users have independent announcement read states. Report changed files, environment setup, migration steps and what was verified. Distinguish mock verification from a live connection check.
