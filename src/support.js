const { view, delayReason } = require('./eta');
// The model only CHOOSES a tool. The sentence is built here from database fields, so no status can be invented.
const tools = [
  { name: 'get_order_status', description: 'Current status and ETA, for "where is my order?"', input_schema: { type: 'object', properties: {} } },
  { name: 'get_delay_reason', description: 'Why the order is late', input_schema: { type: 'object', properties: {} } }
];
const reasons = {
  NONE: 'no delay is detected',
  PAYMENT_PENDING: 'payment has not been confirmed',
  RESTAURANT_NOT_ACCEPTING: 'the restaurant has not accepted it yet',
  KITCHEN_DELAY: 'the kitchen is taking longer than usual',
  NO_RIDER_AVAILABLE: 'no rider has accepted it yet',
  RIDER_SLOW_TO_PICKUP: 'the rider has not picked it up yet',
  SLOW_DELIVERY: 'the trip is taking longer than usual',
  CANCELLED: 'the order was cancelled'
};

async function pick(question) {
  const fallback = /why|late|delay/i.test(question) ? 'get_delay_reason' : 'get_order_status';
  if (!process.env.GROQ_API_KEY) return { tool: fallback, via: 'rules' };
  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.GROQ_API_KEY}` },
      body: JSON.stringify({
        model: process.env.GROQ_MODEL || 'openai/gpt-oss-20b',
        tool_choice: 'required',
        tools: tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } })),
        messages: [{ role: 'user', content: question }]
      })
    });
    const name = (await res.json()).choices?.[0]?.message?.tool_calls?.[0]?.function?.name;
    if (tools.some(t => t.name === name)) return { tool: name, via: 'llm' };
    console.error('llm gave no tool call, status', res.status);
  } catch (e) {
    console.error('llm', e.message);
  }
  return { tool: fallback, via: 'rules' };
}

async function answer(question, o) {
  const { tool, via } = await pick(question);
  const v = await view(o), reason = delayReason(o);
  let text = `Order ${o.id} is ${o.status}.`;
  if (tool === 'get_delay_reason') text += ` Reason: ${reasons[reason]}.`;
  if (v.eta_minutes !== null) text += ` Estimated arrival in about ${v.eta_minutes} minutes.`;
  return { answer: text, tool, via, status: o.status, delay_reason: reason };
}
module.exports = { answer };