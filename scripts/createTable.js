// scripts/createTable.js
import ChimeMeetingHandler from '../service/ChimeMeetingHandler.js';

(async () => {
  try {
    const result = await ChimeMeetingHandler.createTable();
    console.log('✅ Table creation completed:', result);
  } catch (err) {
    console.error('❌ Failed to create table:', err);
    process.exit(1);
  }
})();
