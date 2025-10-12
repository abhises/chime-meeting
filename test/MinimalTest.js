import ChimeMeetingHandler from "../service/ChimeMeetingHandler.js";
import ScyllaDb from "../utils/ScyllaDb.js";

(async () => {
  try {
    // 1) (optional) configure Lambda endpoint if you have one
    ChimeMeetingHandler.CHIME_FUNCTION_URL =
      "";
    await ScyllaDb.loadTableConfigs("./tables.json"); // or "./tables.json"

    // 2) Create test meeting
    const meetingId = await ChimeMeetingHandler.createInstantMeeting(
      "event_demo",
      "user_123"
    );
    console.log("1) returns the meetingid", meetingId);
    // 3) First call → DB miss → generate ONE url → save → return
    const u1 = await ChimeMeetingHandler.getJoinMeetingUrl(
      meetingId,
      "user_122",
      "attendee"
    );
    console.log("2). [Demo] user_456 first joinUrl:", u1);

    // 4) Second call → DB hit → return stored
    const u1Again = await ChimeMeetingHandler.getJoinMeetingUrl(
      meetingId,
      "user_122",
      "attendee"
    );
    console.log("3) .[Demo] user_456 cached joinUrl:", u1Again);

    // 5) Host path (ONE host url)
    const hostUrl = await ChimeMeetingHandler.getJoinMeetingUrl(
      meetingId,
      "user_host",
      "host"
    );
    console.log("4). [Demo] host joinUrl:", hostUrl);
  } catch (e) {
    console.error("[Demo] error:", e?.message || e);
  }
})();
