# chime-meeting

Lightweight Node.js utilities for managing Amazon Chime–style meeting records backed by a ScyllaDB (Alternator) / DynamoDB-compatible API.

This repository provides:

- A meeting handler (`service/ChimeMeetingHandler.js`) that implements create, join, leave, update, and URL-generation logic for meetings.
- A ScyllaDB client (`utils/ScyllaDb.js`) that speaks the DynamoDB Alternator API with request signing, retry/backoff and marshalling helpers.
- Utility modules for safe input sanitisation (`utils/SafeUtils.js`), time helpers (`utils/DateTime.js`) and simple error/log handling.
- A small script to create the required table schema (`scripts/createTable.js`) and a `tables.json` file with the schema.

## Quick start

Prerequisites

- Node.js 18+ (project uses ESM modules)
- A ScyllaDB instance with Alternator endpoint (or a DynamoDB-compatible endpoint). For local development you can run Scylla or use DynamoDB Local.

Install dependencies:

```bash
npm install
```

Set environment variables (recommended) in a `.env` file or via your environment. The important ones are:

- `SCYLLA_ALTERNATOR_ENDPOINT` - URL to your Alternator/DynamoDB endpoint (default: `http://localhost:8000/`).
- `SCYLLA_ACCESS_REGION` - AWS region used when signing requests (default: `us-east-1`).
- `SCYLLA_ACCESS_KEY` - Access key id used for signing requests (can be empty for local endpoints if signing not enforced).
- `SCYLLA_ACCESS_PASSWORD` - Secret access key used for signing requests.
- `ENABLE_CACHE` - Set to `true` to enable in-process caching in `ScyllaDb`.

Example `.env` (for local dev):

```env
SCYLLA_ALTERNATOR_ENDPOINT=http://localhost:8000/
SCYLLA_ACCESS_REGION=us-east-1
SCYLLA_ACCESS_KEY=local
SCYLLA_ACCESS_PASSWORD=local
ENABLE_CACHE=true
```

Create the table (uses the schema defined in `service/ChimeMeetingHandler.js` / `tables.json`):

```bash
npm run createTable
```

If the script errors, check that your Alternator endpoint is reachable and your env vars are set correctly.

## Project structure

- `service/ChimeMeetingHandler.js` — Public meeting API. Methods include:
	- `createTable()` - create table schema in the database
	- `createInstantMeeting(eventId, initiatorId)` - creates an immediate meeting and returns meetingId
	- `createScheduledMeeting(eventId)` - idempotently create a scheduled meeting
	- `joinMeeting(meetingId, userId, role = 'attendee', options = {})` - upsert participant and single role-based joinUrl
	- `getJoinMeetingUrl(meetingId, userId, role = 'attendee')` - DB-first retrieval of a single join URL; generates and persists one if missing
	- `leaveMeeting(meetingId, userId)`, `updateMeetingMetadata`, `validateHost`, `registerMeetingExpiry`, `setMaxAttendees`, `getMeeting`, `updateMeeting`, `deleteMeeting`.

- `utils/ScyllaDb.js` — HTTP client that signs requests with AWS v4 signing and exposes DynamoDB-style operations: `putItem`, `getItem`, `updateItem`, `deleteItem`, `query`, `scan`, `batchWriteItem`, `batchGetItem`, and simulated transactions.

- `utils/SafeUtils.js` — Validation and sanitisation helpers used by the service.
- `utils/DateTime.js` — Convenience date/time helpers built on Luxon.
- `utils/ErrorHandler.js` — Simple in-memory error recorder used throughout the code.
- `tables.json` — Table definitions used by `ScyllaDb.loadTableConfigs()` or as a reference for schema.
- `scripts/createTable.js` — Small runner that calls `ChimeMeetingHandler.createTable()`.
- `test/MinimalTest.js` and `test/FinalTest.js` — quick run scripts that exercise functionality (see below).

## Usage examples

Programmatic usage (example):

```javascript
import ChimeMeetingHandler from './service/ChimeMeetingHandler.js';

// (optional) configure a remote Lambda that returns { hostUrl, attendeeUrl }
ChimeMeetingHandler.CHIME_FUNCTION_URL = process.env.CHIME_FUNCTION_URL || '';

// create table
await ChimeMeetingHandler.createTable();

// create an instant meeting
const meetingId = await ChimeMeetingHandler.createInstantMeeting('event_123', 'user_host');

// join as attendee (providing a joinUrl)
await ChimeMeetingHandler.joinMeeting(meetingId, 'user_456', 'attendee', { joinUrl: 'https://example/j/abc' });

// request or generate a join URL (DB-first)
const joinUrl = await ChimeMeetingHandler.getJoinMeetingUrl(meetingId, 'user_789', 'attendee');
console.log('Join URL:', joinUrl);
```

Command-line tests:

- Minimal test:

```bash
npm run test:minimal
```

- Final test (more comprehensive):

```bash
npm run test:final
```

Both test scripts simply run the JS files under `test/` and will print to stdout.

## Table schema

The primary table used by this project is `chimeMeetings` with the following important attributes:

- PK: `meetingId` (string)
- SK: `meta` (string, constant value `meta` for single-row meeting metadata)
- Other attributes stored on the item: `eventId`, `createdBy`, `createdAt`, `status`, `participants` (array), `expiresAt`, `maxAttendees`, `notes`, etc.

Indexes in `tables.json`:
- `eventId-index` — query meetings by eventId
- `status-index` — query meetings by status and createdAt
- `createdBy-index` — query meetings by creator

The `participants` attribute is an array of participant objects with fields like `{ userId, role, joinedAt, joinUrl? }`.

## Configuration & environment

- Scylla/Dynamo endpoint and credentials are read from environment variables (see Quick start).
- `ChimeMeetingHandler.CHIME_FUNCTION_URL` can be set at runtime to point to a Lambda or service that returns an object { hostUrl, attendeeUrl } — if set and `fetch` is available the handler will POST to it to obtain real join URLs. If not set, a deterministic placeholder URL is generated for testing.

## Notes, caveats and next steps

- ScyllaDb signs requests using AWS v4 signing. For local Alternator/DynamoDB Local endpoints you may be able to use dummy credentials.
- The code expects a DynamoDB-compatible HTTP API. If you plan to use AWS DynamoDB, ensure network/permissions are configured.
- `utils/SafeUtils.sanitizeHtmlWithWhitelist` uses `jsdom` which is not included in `package.json`; install it only if you need the HTML sanitizer (server-side DOM parsing).

Suggested small improvements:

- Add a small CLI wrapper that accepts JSON input for common ops (create/join/get).
- Add unit tests (jest or ava) covering ScyllaDb marshalling and ChimeMeetingHandler flows.

## License

ISC

---

If you'd like, I can also:

- Add a short `USAGE.md` with more examples and payload shapes.
- Wire up `npm test` and basic unit tests.

Tell me which extra you'd like and I'll do it next.
