/** A name mentioned in ordinary conversation is not permission to rename the virtual pet. */
export function confirmedPetName(user: string, name: string, previousAssistant = '') {
  if (!name || name.length > 24 || /(?:不要|不用|别|不想|不叫|不改名|不是.{0,8}名字|don't|do not)/i.test(user)) return false;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const candidate = `[“「\"'‘]?${escaped}[”」\"'’]?`;
  const english = new RegExp(`^(?:(?:please|can you|could you|would you)\\s+)?(?:rename\\s+(?:you|yourself|my pet|the virtual pet)\\s+(?:to\\s+)?|(?:i\\s+(?:will|want to)\\s+)?call\\s+(?:you|my pet|the virtual pet)\\s+|your name (?:is|will be)\\s+)${candidate}[.!?\\s]*$`, 'i');
  if (english.test(user.trim())) return true;
  if (/(?:怎么样|好不好|好听吗|如何|是否|要不要|你觉得|你想.{0,10}(?:叫|名字)|如果|假如|假设)|\b(?:maybe|how about|what about|should)\b/i.test(user)) return false;
  const question = /[?？]|吗[。！!\s]*$/.test(user);
  if (question && !/(?:你能不能|你能|你可以|能不能|可不可以|可以).{0,24}(?:改名|名字改|昵称改|改叫|取名|起名|叫你)/.test(user)) return false;
  const prefix = '(?:(?:请记住|记住|请|麻烦|帮我|给我|替我|帮忙|把|将|以后|从今以后|从今天起|从现在起|现在|就|我决定|我想|我要|我给|我为|我替|给|为|替|你以后|你从今以后|你能不能|你能|你可以|能不能|可不可以|可以|能)[，,：:\\s]*){0,8}';
  const target = '(?:你(?:的)?|这只猫(?:的)?|这只宠物(?:的)?|这个伙伴(?:的)?)?';
  const ending = '[吧呀啊吗呢？?。！!，,\\s]*(?:请记住(?:这个名字)?[。！!]*)?';
  const command = new RegExp(`^${prefix}${target}(?:名字|昵称)?(?:改成|改为|改叫|改名(?:为|叫|成)?|取名(?:为|叫)?|起名(?:为|叫)?|叫(?:你)?)\\s*${candidate}${ending}$`, 'i');
  const statement = new RegExp(`^${prefix}你的(?:名字|昵称)(?:就是|是|叫)\\s*${candidate}${ending}$`, 'i');
  if (command.test(user.trim()) || statement.test(user.trim())) return true;
  const confirmation = user.trim().length <= 30 && /^(?:好[呀啊的]?|可以|行|确定|同意|就这个(?:名字)?|就这样|用这个名字|yes|okay|ok|agreed)[，,。.!！\s]*(?:就(?:用|叫)这个(?:名字)?[吧。！!]*)?$/i.test(user.trim());
  const suggestion = new RegExp(`(?:叫我|我的名字(?:是|叫|就叫)?|给我.{0,5}(?:起名|取名)(?:为|叫)?|\\b(?:call me|name me|my name(?: is| will be)?))\\s*${candidate}(?=$|[”」\"'’、，,。.!！？?\\s]|(?:吧|怎么样|好不好|可以|好吗|行吗))`, 'i');
  return confirmation && suggestion.test(previousAssistant);
}
