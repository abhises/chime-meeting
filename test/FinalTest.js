import ChimeMeetingHandler from '../service/ChimeMeetingHandler.js';
import {DateTime,ScyllaDb} from '../utils/index.js';

(async () => {
  try {
    // 1) Create the table
    // await ChimeMeetingHandler.createTable();
        await ScyllaDb.loadTableConfigs("./tables.json"); // or "./tables.json"


    // 2) Create an instant meeting
    const instantMeetingId = await ChimeMeetingHandler.createInstantMeeting('event_123', 'user_host');
    console.log('1). Instant meeting created:', instantMeetingId);

    // 3) Create a scheduled meeting (idempotent)
    const scheduledMeetingId = await ChimeMeetingHandler.createScheduledMeeting('event_future');
    console.log('2). Scheduled meeting created:', scheduledMeetingId);

    // 4) Join meeting (attendee)
    const joinRes = await ChimeMeetingHandler.joinMeeting(instantMeetingId, 'user_456', 'attendee', {
      joinUrl: 'https://placeholder/join/user_456'
    });
    console.log('3). User_456 joined:', joinRes);

    // 5) Join meeting (host, generate or DB fetch joinUrl automatically)
    const hostUrl = await ChimeMeetingHandler.getJoinMeetingUrl(instantMeetingId, 'user_host', 'host');
    console.log('4). Host joinUrl:', hostUrl);

    // 6) Join meeting (attendee, fetch/generate joinUrl automatically)
    const attendeeUrl = await ChimeMeetingHandler.getJoinMeetingUrl(instantMeetingId, 'user_789', 'attendee');
    console.log('5). User_789 joinUrl:', attendeeUrl);

    // 7) Re-join same user (should return cached DB value, no new generation)
    const cached = await ChimeMeetingHandler.getJoinMeetingUrl(instantMeetingId, 'user_789', 'attendee');
    console.log('6). User_789 cached joinUrl:', cached);

    // 8) Leave meeting
    const leaveRes = await ChimeMeetingHandler.leaveMeeting(instantMeetingId, 'user_456');
    console.log('7). User_456 left:', leaveRes);

    // 9) Validate if user_host is host
    const isHost = await ChimeMeetingHandler.validateHost(instantMeetingId, 'user_host');
    console.log('8). Is user_host a host?', isHost);

    // 10) Register expiry
    const expiry = DateTime.addMinutesToNow(30);
    await ChimeMeetingHandler.registerMeetingExpiry(instantMeetingId, expiry);
    console.log('10). Expiry set at:', expiry);

    // 11) Set max attendees
    await ChimeMeetingHandler.setMaxAttendees(instantMeetingId, 5);
    console.log('11). Max attendees set.');

    // 12) Update metadata
    await ChimeMeetingHandler.updateMeetingMetadata(instantMeetingId, { status: 'in_progress' });
    console.log('12). Meeting status updated.');

    // 13) Get meeting record (snapshot)
    const snapshot = await ChimeMeetingHandler.getMeeting(instantMeetingId);
    console.log('13). Meeting snapshot:', JSON.stringify(snapshot, null, 2));

    // 14) Update meeting (direct key update)
    await ChimeMeetingHandler.updateMeeting(instantMeetingId, { notes: 'Test note' });
    console.log('14). Meeting updated with notes.');

    // 15) Delete scheduled meeting
    const del = await ChimeMeetingHandler.deleteMeeting(scheduledMeetingId);
    console.log('Scheduled meeting deleted:', del);

  } catch (err) {
    console.error('Demo error:', err);
    
  }
})();