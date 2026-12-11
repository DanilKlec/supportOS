import { bonusPool } from '../server/bonus-catalog/data.js';
import { pollSlackBonuses, slackBonusConfig } from '../server/bonus-catalog/slack.js';

let pool;
try {
 const cfg = slackBonusConfig();
 pool = bonusPool('worker');
 const outcome = await pollSlackBonuses(pool, cfg);
 console.log(JSON.stringify({ event: 'bonus_slack_poll', ...outcome }));
 if (outcome?.replyFailures) process.exitCode = 1;
} catch (error) {
 // SQL exceptions may contain private support data; never write those to logs.
 const message = /^(?:Slack API: [a-z_0-9]+|Bonus extraction provider HTTP [1-5][0-9]{2})$/.test(error.message) ? error.message : 'Check PostgreSQL connectivity, schema and BONUS_* configuration';
 console.error(JSON.stringify({ event: 'bonus_slack_poll_failed', message }));
 process.exitCode = 1;
} finally {
 await pool?.end();
}
