import ScyllaDb from './ScyllaDb.js';
import Logger from './Logger Final (1).js';
import ErrorHandler from './ErrorHandler.js';
import SafeUtils from './SafeUtils.js';
import DateTime from './DateTime (1).js';

/**
 * ChimeMeetingHandler
 * - DB-first retrieval of a SINGLE role-based join URL per user.
 * - If missing in DB → generate ONE url (based on role) → persist via joinMeeting() → return it.
 * - No setUrlProvider, no DI, no attendeeUrl.
 */
export default class ChimeMeetingHandler {
  static TABLE_NAME = 'chimeMeetings';

  /**
   * Optional Lambda that returns { hostUrl, attendeeUrl }.
   * If left empty, a deterministic placeholder URL is generated for tests.
   */
  static CHIME_FUNCTION_URL = '';

  /**
   * Create the chimeMeetings table schema
   */
  static async createTable() {
    try {
      const schema = SafeUtils.sanitizeValidate({
        TableName: { value: this.TABLE_NAME, type: 'string', required: true },
        PK: { value: 'meetingId', type: 'string', required: true },
        SK: { value: 'meta', type: 'string', required: true },
        BillingMode: { value: 'PAY_PER_REQUEST', type: 'string' },
        AttributeDefinitions: {
          value: [
            { AttributeName: 'meetingId', AttributeType: 'S' },
            { AttributeName: 'eventId', AttributeType: 'S' },
            { AttributeName: 'createdBy', AttributeType: 'S' },
            { AttributeName: 'status', AttributeType: 'S' },
            { AttributeName: 'createdAt', AttributeType: 'S' }
          ],
          type: 'array', required: true
        },
        KeySchema: {
          value: [
            { AttributeName: 'meetingId', KeyType: 'HASH' },
            { AttributeName: 'meta', KeyType: 'RANGE' }
          ],
          type: 'array', required: true
        },
        GlobalSecondaryIndexes: {
          value: [
            {
              IndexName: 'eventId-index',
              KeySchema: [
                { AttributeName: 'eventId', KeyType: 'HASH' },
                { AttributeName: 'createdAt', KeyType: 'RANGE' }
              ],
              Projection: { ProjectionType: 'ALL' }
            }
          ],
          type: 'array'
        }
      });

      Logger.writeLog({ flag: 'startup', action: 'Create chimeMeetings table', message: 'Creating Scylla table', data: { table: schema.TableName } });
      const result = await ScyllaDb.createTable(schema);
      Logger.writeLog({ flag: 'startup', action: 'chimeMeetings table created', message: 'Table created successfully', data: result });
      return result;

    } catch (err) {
      ErrorHandler.add_error('Failed to create chimeMeetings table', err);
      Logger.writeLog({ flag: 'system_error', action: 'Create table error', message: err.message, critical: true, data: { stack: err.stack } });
      throw err;
    }
  }

  /**
   * Create a new instant meeting (atomic)
   */
  static async createInstantMeeting(eventId, initiatorId) {
    try {
      const now = DateTime.generateRelativeTimestamp();
      const meetingId = `meet_${eventId}_${Date.now()}`;

      const item = SafeUtils.sanitizeValidate({
        meetingId: { value: meetingId, type: 'string', required: true },
        meta: { value: 'meta', type: 'string' },
        eventId: { value: eventId, type: 'string' },
        createdBy: { value: initiatorId, type: 'string' },
        createdAt: { value: now, type: 'string' },
        status: { value: 'active', type: 'string' },
        participants: {
          value: [{ userId: initiatorId, role: 'host', joinedAt: now }],
          type: 'array'
        }
      });

      await ScyllaDb.putItem(this.TABLE_NAME, item);
      return meetingId;

    } catch (err) {
      ErrorHandler.add_error('createInstantMeeting failed', { eventId, initiatorId, err });
      return null;
    }
  }

  /**
   * Create a scheduled meeting once only (atomic)
   */
  static async createScheduledMeeting(eventId) {
    try {
      const meetingId = `meet_${eventId}`;
      const now = DateTime.generateRelativeTimestamp();
      const key = { meetingId, meta: 'meta' };

      const exists = await ScyllaDb.getItem(this.TABLE_NAME, key);
      if (exists) return meetingId;

      const item = SafeUtils.sanitizeValidate({
        meetingId: { value: meetingId, type: 'string', required: true },
        meta: { value: 'meta', type: 'string' },
        eventId: { value: eventId, type: 'string' },
        createdBy: { value: 'auto', type: 'string' },
        createdAt: { value: now, type: 'string' },
        status: { value: 'waiting', type: 'string' },
        participants: { value: [], type: 'array' }
      });

      await ScyllaDb.putItem(this.TABLE_NAME, item);
      return meetingId;

    } catch (err) {
      ErrorHandler.add_error('createScheduledMeeting failed', { eventId, err });
      return null;
    }
  }

  /**
   * Join an existing meeting and append to participants (idempotent upsert of ONE role-based joinUrl).
   * @param {string} meetingId
   * @param {string} userId
   * @param {string} [role='attendee']
   * @param {object} [options={}]
   * @param {string} [options.joinUrl] - the SINGLE url for this user's role
   */
  static async joinMeeting(meetingId, userId, role = 'attendee', options = {}) {
    try {
      const record = await this.getMeeting(meetingId);
      if (!record) return false;

      const sanitized = SafeUtils.sanitizeValidate({
        joinUrl: { value: options?.joinUrl ?? '', type: 'string', required: false }
      });
      const joinUrl = sanitized.joinUrl || undefined;

      const now = DateTime.generateRelativeTimestamp();
      const list = Array.isArray(record.participants) ? [...record.participants] : [];
      const idx = list.findIndex(p => p?.userId === userId);

      if (idx >= 0) {
        const existing = { ...list[idx] };
        if (joinUrl) existing.joinUrl = joinUrl;
        if (role && role !== existing.role) existing.role = role;
        list[idx] = existing;
      } else {
        list.push({
          userId,
          role,
          joinedAt: now,
          ...(joinUrl ? { joinUrl } : {})
        });
      }

      return await this.updateMeeting(meetingId, { participants: list });

    } catch (err) {
      ErrorHandler.add_error('joinMeeting failed', { meetingId, userId, role, options, err });
      return false;
    }
  }

  /**
   * Leave a meeting — remove from participants
   */
  static async leaveMeeting(meetingId, userId) {
    const record = await this.getMeeting(meetingId);
    if (!record) return false;

    const updated = record.participants?.filter(p => p.userId !== userId) || [];
    return await this.updateMeeting(meetingId, { participants: updated });
  }

  /**
   * Update metadata fields of a meeting
   */
  static async updateMeetingMetadata(meetingId, metadata = {}) {
    return await this.updateMeeting(meetingId, metadata);
  }

  /**
   * Check if a user is host in a meeting
   */
  static async validateHost(meetingId, userId) {
    const record = await this.getMeeting(meetingId);
    if (!record || !Array.isArray(record.participants)) return false;
    return record.participants.some(p => p.userId === userId && p.role === 'host');
  }

  /**
   * Register meeting expiry time
   */
  static async registerMeetingExpiry(meetingId, expiresAt) {
    return await this.updateMeeting(meetingId, { expiresAt });
  }

  /**
   * Set a maximum number of attendees
   */
  static async setMaxAttendees(meetingId, maxAttendees) {
    return await this.updateMeeting(meetingId, { maxAttendees });
  }

  /**
   * Get full meeting record
   */
  static async getMeeting(meetingId) {
    try {
      return await ScyllaDb.getItem(this.TABLE_NAME, { meetingId, meta: 'meta' });
    } catch (err) {
      ErrorHandler.add_error('getMeeting failed', { meetingId, err });
      return null;
    }
  }

  /**
   * Generic meeting update method
   */
  static async updateMeeting(meetingId, updates = {}) {
    try {
      const key = { meetingId, meta: 'meta' };
      const clean = SafeUtils.sanitizeValidate(updates);
      return await ScyllaDb.updateItem(this.TABLE_NAME, key, clean);
    } catch (err) {
      ErrorHandler.add_error('updateMeeting failed', { meetingId, updates, err });
      return false;
    }
  }

  /**
   * Permanently delete a meeting record
   */
  static async deleteMeeting(meetingId) {
    try {
      return await ScyllaDb.deleteItem(this.TABLE_NAME, { meetingId, meta: 'meta' });
    } catch (err) {
      ErrorHandler.add_error('deleteMeeting failed', { meetingId, err });
      return false;
    }
  }

  /**
   * DB-only: get the SINGLE stored joinUrl for a user in a meeting.
   * @returns {Promise<string|null>}
   */
  static async getMeetingJoinUrl(meetingId, userId) {
    try {
      const safe = SafeUtils.sanitizeValidate({
        meetingId: { value: meetingId, type: 'string', required: true },
        userId: { value: userId, type: 'string', required: true }
      });

      const record = await this.getMeeting(safe.meetingId);
      if (!record || !Array.isArray(record.participants)) return null;

      const participant = record.participants.find(p => p?.userId === safe.userId);
      if (!participant) return null;

      return participant.joinUrl || null;

    } catch (err) {
      ErrorHandler.add_error('Failed to getMeetingJoinUrl', err);
      Logger.writeLog({
        flag: 'meeting_error',
        action: 'getMeetingJoinUrl',
        message: err.message,
        critical: false,
        data: { meetingId, userId, stack: err.stack }
      });
      return null;
    }
  }

  /**
   * DB-first retrieval of ONE role-based join URL for a user.
   * If missing → generate ONE url (role-based) → persist → return string.
   * @returns {Promise<string>} joinUrl
   */
  static async getJoinMeetingUrl(meetingId, userId, role = 'attendee') {
    try {
      // 1) Check DB first
      const existingJoin = await this.getMeetingJoinUrl(meetingId, userId);
      if (existingJoin) {
        Logger.writeLog({
          flag: 'meeting_info',
          action: 'getJoinMeetingUrl',
          message: 'Returning stored joinUrl from DB',
          data: { meetingId, userId, role }
        });
        return existingJoin;
      }

      // 2) Generate ONE url (role-based)
      const generatedJoinUrl = await this._generateJoinUrl(meetingId, userId, role);
      if (!generatedJoinUrl) {
        const errMsg = 'URL generation returned empty joinUrl.';
        ErrorHandler.add_error('getJoinMeetingUrl:empty_generation', { meetingId, userId, role });
        Logger.writeLog({ flag: 'integration', action: 'getJoinMeetingUrl', message: errMsg, data: { meetingId, userId, role } });
        throw new Error(errMsg);
      }

      // 3) Persist to DB (idempotent upsert)
      const saved = await this.joinMeeting(meetingId, userId, role, { joinUrl: generatedJoinUrl });
      if (!saved) {
        const errMsg = 'Failed to persist generated joinUrl to DB.';
        ErrorHandler.add_error('getJoinMeetingUrl:save_failed', { meetingId, userId, role, generatedJoinUrl });
        Logger.writeLog({ flag: 'meeting_error', action: 'getJoinMeetingUrl', message: errMsg, data: { meetingId, userId, role } });
        throw new Error(errMsg);
      }

      return generatedJoinUrl;

    } catch (err) {
      ErrorHandler.add_error('getJoinMeetingUrl failed', { meetingId, userId, role, err });
      Logger.writeLog({
        flag: 'meeting_error',
        action: 'getJoinMeetingUrl',
        message: err.message,
        critical: false,
        data: { meetingId, userId, role, stack: err.stack }
      });
      throw err;
    }
  }

  /**
   * INTERNAL: Generate ONE role-based join URL.
   * - If CHIME_FUNCTION_URL is set and fetch is available, POST and choose role-specific url.
   * - Otherwise fallback to deterministic placeholder (for tests).
   * Expected Lambda response: { hostUrl, attendeeUrl }
   */
  static async _generateJoinUrl(meetingId, userId, role) {
    try {
      // Use Lambda if configured
      if (this.CHIME_FUNCTION_URL && typeof globalThis?.fetch === 'function') {
        const res = await globalThis.fetch(this.CHIME_FUNCTION_URL, { method: 'POST' });
        const data = await res.json().catch(() => ({}));
        const joinUrl = role === 'host' ? data?.hostUrl : data?.attendeeUrl;

        Logger.writeLog({
          flag: 'integration',
          action: '_generateJoinUrl',
          message: 'Fetched joinUrl from Lambda',
          data: { meetingId, userId, role, from: 'lambda', hasUrl: Boolean(joinUrl) }
        });

        return joinUrl || null;
      }

      // Fallback placeholder (deterministic)
      const ts = Date.now();
      const base = role === 'host' ? 'host' : 'attendee';
      const joinUrl = `https://chime.local/${base}/${encodeURIComponent(meetingId)}/${encodeURIComponent(userId)}/${ts}`;

      Logger.writeLog({
        flag: 'integration',
        action: '_generateJoinUrl',
        message: 'Generated placeholder joinUrl (no Lambda configured)',
        data: { meetingId, userId, role, from: 'placeholder' }
      });

      return joinUrl;

    } catch (err) {
      ErrorHandler.add_error('_generateJoinUrl failed', { meetingId, userId, role, err });
      Logger.writeLog({
        flag: 'integration_error',
        action: '_generateJoinUrl',
        message: err.message,
        critical: false,
        data: { meetingId, userId, role, stack: err.stack }
      });
      return null;
    }
  }
}

/* ===============================
 * Minimal usage demo (optional)
 * ===============================
(async () => {
  try {
    // 1) (optional) configure Lambda endpoint if you have one
    // ChimeMeetingHandler.CHIME_FUNCTION_URL = "https://your-lambda-url.amazonaws.com/meeting";

    // 2) Create test meeting
    const meetingId = await ChimeMeetingHandler.createInstantMeeting('event_demo', 'user_host');

    // 3) First call → DB miss → generate ONE url → save → return
    const u1 = await ChimeMeetingHandler.getJoinMeetingUrl(meetingId, 'user_456', 'attendee');
    console.log('[Demo] user_456 first joinUrl:', u1);

    // 4) Second call → DB hit → return stored
    const u1Again = await ChimeMeetingHandler.getJoinMeetingUrl(meetingId, 'user_456', 'attendee');
    console.log('[Demo] user_456 cached joinUrl:', u1Again);

    // 5) Host path (ONE host url)
    const hostUrl = await ChimeMeetingHandler.getJoinMeetingUrl(meetingId, 'user_host', 'host');
    console.log('[Demo] host joinUrl:', hostUrl);
  } catch (e) {
    console.error('[Demo] error:', e?.message || e);
  }
})();



import ChimeMeetingHandler from './ChimeMeetingHandler.js';
import DateTime from './DateTime (1).js';

(async () => {
  try {
    // 1) Create the table
    await ChimeMeetingHandler.createTable();

    // 2) Create an instant meeting
    const instantMeetingId = await ChimeMeetingHandler.createInstantMeeting('event_123', 'user_host');
    console.log('Instant meeting created:', instantMeetingId);

    // 3) Create a scheduled meeting (idempotent)
    const scheduledMeetingId = await ChimeMeetingHandler.createScheduledMeeting('event_future');
    console.log('Scheduled meeting created:', scheduledMeetingId);

    // 4) Join meeting (attendee)
    const joinRes = await ChimeMeetingHandler.joinMeeting(instantMeetingId, 'user_456', 'attendee', {
      joinUrl: 'https://placeholder/join/user_456'
    });
    console.log('User_456 joined:', joinRes);

    // 5) Join meeting (host, generate or DB fetch joinUrl automatically)
    const hostUrl = await ChimeMeetingHandler.getJoinMeetingUrl(instantMeetingId, 'user_host', 'host');
    console.log('Host joinUrl:', hostUrl);

    // 6) Join meeting (attendee, fetch/generate joinUrl automatically)
    const attendeeUrl = await ChimeMeetingHandler.getJoinMeetingUrl(instantMeetingId, 'user_789', 'attendee');
    console.log('User_789 joinUrl:', attendeeUrl);

    // 7) Re-join same user (should return cached DB value, no new generation)
    const cached = await ChimeMeetingHandler.getJoinMeetingUrl(instantMeetingId, 'user_789', 'attendee');
    console.log('User_789 cached joinUrl:', cached);

    // 8) Leave meeting
    const leaveRes = await ChimeMeetingHandler.leaveMeeting(instantMeetingId, 'user_456');
    console.log('User_456 left:', leaveRes);

    // 9) Validate if user_host is host
    const isHost = await ChimeMeetingHandler.validateHost(instantMeetingId, 'user_host');
    console.log('Is user_host a host?', isHost);

    // 10) Register expiry
    const expiry = DateTime.addMinutesToNow(30);
    await ChimeMeetingHandler.registerMeetingExpiry(instantMeetingId, expiry);
    console.log('Expiry set at:', expiry);

    // 11) Set max attendees
    await ChimeMeetingHandler.setMaxAttendees(instantMeetingId, 5);
    console.log('Max attendees set.');

    // 12) Update metadata
    await ChimeMeetingHandler.updateMeetingMetadata(instantMeetingId, { status: 'in_progress' });
    console.log('Meeting status updated.');

    // 13) Get meeting record (snapshot)
    const snapshot = await ChimeMeetingHandler.getMeeting(instantMeetingId);
    console.log('Meeting snapshot:', JSON.stringify(snapshot, null, 2));

    // 14) Update meeting (direct key update)
    await ChimeMeetingHandler.updateMeeting(instantMeetingId, { notes: 'Test note' });
    console.log('Meeting updated with notes.');

    // 15) Delete scheduled meeting
    const del = await ChimeMeetingHandler.deleteMeeting(scheduledMeetingId);
    console.log('Scheduled meeting deleted:', del);

  } catch (err) {
    console.error('Demo error:', err);
  }
})();