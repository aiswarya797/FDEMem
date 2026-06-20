function detectProvider(explicit) {
  if (explicit && explicit !== "auto") return explicit;
  if (process.env.OPENAI_API_KEY) return "openai";
  if (process.env.ANTHROPIC_API_KEY) return "anthropic";
  if (process.env.OLLAMA_HOST) return "ollama";
  return "none";
}

async function complete({ provider = "auto", model, system, messages }) {
  const chosen = detectProvider(provider);
  if (chosen === "openai") return openaiComplete({ model: model || "gpt-4o-mini", system, messages });
  if (chosen === "anthropic") return anthropicComplete({ model: model || "claude-3-5-sonnet-latest", system, messages });
  if (chosen === "ollama") return ollamaComplete({ model: model || process.env.OLLAMA_MODEL || "llama3.1", system, messages });
  throw new Error("no LLM configured. Set OPENAI_API_KEY, ANTHROPIC_API_KEY, or OLLAMA_HOST, or run without --llm.");
}

async function openaiComplete({ model, system, messages }) {
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      messages: [{ role: "system", content: system }, ...messages],
    }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || "OpenAI request failed");
  return data.choices?.[0]?.message?.content || "";
}

async function anthropicComplete({ model, system, messages }) {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      system,
      max_tokens: 1800,
      temperature: 0.2,
      messages,
    }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || "Anthropic request failed");
  return (data.content || []).map((item) => item.text || "").join("\n");
}

async function ollamaComplete({ model, system, messages }) {
  const host = (process.env.OLLAMA_HOST || "http://localhost:11434").replace(/\/$/, "");
  const prompt = [`SYSTEM:\n${system}`, ...messages.map((message) => `${message.role.toUpperCase()}:\n${message.content}`)].join("\n\n");
  const response = await fetch(`${host}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, prompt, stream: false }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Ollama request failed");
  return data.response || "";
}

module.exports = { complete, detectProvider };
