// Hand-written call shapes. want = the one command relayed; null = nothing relayed.
// ignored = dropped on purpose, so Execute still returns true. Any other null row
// found no command, and returns false.
export const REDEEM = { redemptionId: 'rd-1', rewardId: 'rw-1', rewardName: 'Spin the wheel', user: 'redeemer', userId: 'u200' };
export const ACTION_ROWS = [
  { name: 'control page command', args: { command: 'status', value: '', fortunaCommand: 'status', fortunaValue: '' }, want: { command: 'status' } },
  { name: 'older sidecar still relays', args: { command: '__status', value: '{}' }, want: { command: '__status', value: '{}' } },
  { name: 'Set Argument can\'t rewrite the status relay', args: { command: 'spin', value: 'x', fortunaCommand: '__status', fortunaValue: '{"a":1}' }, want: { command: '__status', value: '{"a":1}' } },
  { name: 'reserved command ignores a fixed value', args: { fortunaCommand: 'status', value: 'x' }, want: { command: 'status' } },
  { name: 'chat !entry relays the viewer', args: { command: '!entry', commandId: 'c1', rawInput: 'hi', user: 'chatter', userId: 'u1' }, want: { origin: 'chat', command: 'entry', user: 'chatter', userId: 'u1' } },
  { name: 'chat !wheel splits command and value', args: { command: '!wheel', commandId: 'c2', rawInput: 'addEntry Run it back | bad' }, want: { origin: 'chat', command: 'addEntry', value: 'Run it back | bad' } },
  { name: 'chat !wheel keeps non-ASCII text', args: { command: '!wheel', commandId: 'c2', rawInput: 'addEntry Привет | good' }, want: { origin: 'chat', command: 'addEntry', value: 'Привет | good' } },
  { name: 'chat !wheel spin keeps its options', args: { command: '!wheel', commandId: 'c2', rawInput: 'spin {"removeAfter":true}' }, want: { origin: 'chat', command: 'spin', value: '{"removeAfter":true}' } },
  { name: 'chat !spin drops viewer text', args: { command: '!spin', commandId: 'c3', rawInput: '{"removeAfter":true}' }, want: { origin: 'chat', command: 'spin' } },
  { name: 'chat !wheel can\'t forge the status relay', args: { __source: 'CommandTriggered', command: '!wheel', commandId: '11111111-2222-3333-4444-555555555555', rawInput: '__status {"entryCount":"<img src=x onerror=alert(1)>"}', user: 'chatter', userId: 'u1' }, want: null, ignored: true },
  { name: 'chat !wheel can\'t send a bare __status', args: { command: '!wheel', commandId: 'c2', rawInput: '__status' }, want: null, ignored: true },
  { name: 'leading spaces don\'t slip a reserved command past chat', args: { command: '!wheel', commandId: 'c2', rawInput: '   __status {}' }, want: null, ignored: true },
  { name: 'chat !wheel refuses any __ command', args: { command: '!wheel', commandId: 'c2', rawInput: '__other x' }, want: null, ignored: true },
  { name: 'a chat command named __status is refused', args: { command: '!__status', commandId: 'c3' }, want: null, ignored: true },
  { name: 'chat rejects an unknown command with one underscore', args: { command: '!wheel', commandId: 'c2', rawInput: '_status x' }, want: null, ignored: true },
  { name: 'reserved args beat a chat trigger\'s commandId', args: { command: '!wheel', commandId: 'c2', rawInput: 'spin', fortunaCommand: '__status', fortunaValue: '{"a":1}' }, want: { command: '__status', value: '{"a":1}' } },
  { name: 'redeem spins', args: { ...REDEEM, rawInput: '' }, want: { origin: 'reward', command: 'spin', user: 'redeemer' } },
  { name: 'redeem with no rawInput spins', args: REDEEM, want: { origin: 'reward', command: 'spin' } },
  { name: 'redeem text never runs as a command', args: { ...REDEEM, rawInput: 'clearEntries' }, want: { origin: 'reward', command: 'spin' } },
  { name: 'reward ignores a stray value without an operator command', args: { ...REDEEM, value: '{"removeAfter":true}' }, want: { origin: 'reward', command: 'spin' } },
  { name: 'redeem with another status still spins', args: { ...REDEEM, rewardStatus: 'unfulfilled' }, want: { origin: 'reward', command: 'spin' } },
  { name: 'a separate action\'s command beats the redeem default', args: { ...REDEEM, command: 'entry' }, want: { command: 'entry', user: 'redeemer' } },
  { name: 'approving a redeem doesn\'t spin', args: { ...REDEEM, rewardStatus: ' fulfilled ' }, want: null, ignored: true },
  { name: 'rejecting a redeem doesn\'t spin', args: { ...REDEEM, rewardStatus: 'Canceled' }, want: null, ignored: true },
  { name: 'a Skip Queue redeem marked fulfilled still spins', args: { ...REDEEM, __source: 'TwitchRewardRedemption', rewardStatus: 'fulfilled' }, want: { origin: 'reward', command: 'spin' } },
  { name: 'Reward Redemption Updated is ignored', args: { ...REDEEM, __source: 'TwitchRewardRedemptionUpdated' }, want: null, ignored: true },
  { name: 'Reward Redemption Updated is ignored with any status', args: { ...REDEEM, __source: 'TwitchRewardRedemptionUpdated', rewardStatus: 'unfulfilled' }, want: null, ignored: true },
  { name: 'a final status is ignored under another source', args: { ...REDEEM, __source: 'SomethingElse', rewardStatus: 'canceled' }, want: null, ignored: true },
  { name: 'a blank command relays nothing', args: { command: '   ' }, want: null },
  { name: 'a blank redemptionId relays nothing', args: { redemptionId: '  ', rawInput: 'spin' }, want: null },
  { name: 'a redeem with a null __source spins', args: { ...REDEEM, __source: null }, want: { origin: 'reward', command: 'spin' } },
  { name: 'a blank commandId isn\'t a chat trigger', args: { command: 'addEntry', value: 'Thing', commandId: '  ' }, want: { command: 'addEntry', value: 'Thing' } },
  { name: 'every leading ! is stripped from a chat command', args: { command: '!!entry', commandId: 'c1' }, want: { origin: 'chat', command: 'entry' } },
  { name: 'a blank reserved command falls through', args: { fortunaCommand: '  ', command: 'status' }, want: { command: 'status' } },
  { name: 'a blank user isn\'t relayed', args: { command: 'status', user: ' ', userId: '' }, want: { command: 'status', user: null, userId: null } },
  { name: 'a real Guid commandId reads as a chat trigger', args: { command: '!entry', commandId: '11111111-2222-3333-4444-555555555555', user: 'chatter' }, want: { origin: 'chat', command: 'entry', user: 'chatter' } },
  { name: 'a real Command Triggered run isn\'t taken for a cooldown', args: { __source: 'CommandTriggered', command: '!entry', commandId: '11111111-2222-3333-4444-555555555555', user: 'chatter' }, want: { origin: 'chat', command: 'entry', user: 'chatter' } },
  { name: 'Command Cooldown doesn\'t run the command', args: { __source: 'CommandCooldown', command: '!spin', commandId: 'c3', rawInput: '' }, want: null, ignored: true },
  { name: 'a separate action on Reward Redemption Updated keeps its command', args: { ...REDEEM, __source: 'TwitchRewardRedemptionUpdated', command: 'entry' }, want: { command: 'entry', user: 'redeemer' } },
  { name: 'Kick reward text never runs as a command', args: { rawInput: 'clearEntries', 'reward.id': 'k1' }, want: null },
  { name: 'other trigger text never runs as a command', args: { rawInput: 'clearEntries', message: 'clearEntries' }, want: null },
  { name: 'no arguments relays nothing', args: {}, want: null },
  ...[
    ['OpEnEnTrIeS', 'openEntries', '{"windowSec":45}'], ['CLOSEENTRIES', 'closeEntries'],
    ['SPIN', 'spin'], ['aDdEnTrY', 'addEntry', 'Keep THIS | good'], ['rEmOvEeNtRy', 'removeEntry', 'Keep THIS'],
    ['REMOVEDRAWN', 'removeDrawn'], ['sTaTuS', 'status'],
    ['ClearEntries', 'clearEntries', 'ALL'], ['CLEARENTRIES', 'clearEntries', 'Chat'],
    ['clearentries', 'clearEntries', 'StReAmEr'],
  ].map(([raw, command, value = '']) => ({
    name: 'chat normalizes ' + raw + ' ' + value,
    args: { command: '!WHEEL', commandId: 'mod', rawInput: '  ' + raw + '\t' + value + '   ' },
    want: { command, value: command === 'clearEntries' ? value.toLowerCase() : value, origin: 'chat' },
  })),
  ...['clearEntries', 'clearEntries   ', 'clearEntries others', 'clearEntries all now',
    'setEntries []', 'SeTSETTINGS {}', 'setTag {}', 'entry', 'unknown', 'z'.repeat(300)].map((rawInput, i) => ({
    name: 'chat refuses ' + rawInput.slice(0, 24) + ' (' + i + ')',
    args: { command: '!wheel', commandId: 'mod', rawInput }, want: null, ignored: true,
  })),
  { name: 'direct triggers cannot clear the wheel', args: { command: '!clearEntries', commandId: 'direct', rawInput: 'all' }, want: null, ignored: true },
  { name: 'operator clear keeps its blank default even with viewer context', args: { command: 'clearEntries', user: 'host' }, want: { command: 'clearEntries', user: 'host' } },
  { name: 'operator can still replace the list', args: { command: 'setEntries', value: '[]' }, want: { command: 'setEntries', value: '[]' } },
  { name: 'operator can still edit settings', args: { command: 'setSettings', value: '{}' }, want: { command: 'setSettings', value: '{}' } },
  { name: 'status logs omit private fields regardless of case', args: { command: 'STATUS', value: 'private', user: 'host' }, want: { command: 'STATUS', value: 'private' } },
  { name: 'long commands reach the sidecar intact', args: { command: 'setEntries', value: '😀'.repeat(240) }, want: { command: 'setEntries', value: '😀'.repeat(240) } },
  { name: 'a bare wheel command logs a single refusal', args: { command: '!wheel', commandId: 'mod', rawInput: '  ' }, want: null, ignored: true },
  { name: 'direct status drops viewer text', args: { command: '!status', commandId: 'direct', rawInput: 'private' }, want: { command: 'status', origin: 'chat' } },
  { name: 'explicit spin cannot replay a reward update', args: { ...REDEEM, command: 'SPIN', __source: 'TwitchRewardRedemptionUpdated' }, want: null, ignored: true },
  { name: 'canceled reward cannot replay an explicit spin', args: { ...REDEEM, command: 'spin', rewardStatus: 'canceled' }, want: null, ignored: true },
  { name: 'a separate action can request a reward spin', args: { ...REDEEM, command: 'spin' }, want: { origin: 'reward', command: 'spin' } },
];

export const rowMatches = (row, relayed) => (row.want === null
  ? relayed.length === 0
  : relayed.length === 1 && relayed[0].type === 'fortuna:command' && relayed[0].command === row.want.command
    && relayed[0].origin === (row.want.origin ?? 'operator')
    && relayed[0].value === (row.want.value ?? '') && (row.want.user === undefined || (relayed[0].user ?? null) === row.want.user)
    && (row.want.userId === undefined || (relayed[0].userId ?? null) === row.want.userId));
