exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") {
    return {
      statusCode: 200,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Allow-Methods": "POST, OPTIONS"
      },
      body: ""
    };
  }

  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method Not Allowed" };
  }

  const cors = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" };

  // Fail loud and early if the key is missing, instead of letting Groq
  // return a 401 that then gets swallowed further down.
  if (!process.env.GROQ_API_KEY) {
    console.error("GROQ_API_KEY is not set in Netlify environment variables.");
    return {
      statusCode: 500,
      headers: cors,
      body: JSON.stringify({ error: "Server is missing GROQ_API_KEY. Set it in Netlify > Site settings > Environment variables." })
    };
  }

  let messages, system;
  try {
    ({ messages, system } = JSON.parse(event.body));
    if (!Array.isArray(messages)) throw new Error("messages must be an array");
  } catch (err) {
    console.error("Bad request body:", err.message);
    return { statusCode: 400, headers: cors, body: JSON.stringify({ error: "Invalid request body." }) };
  }

  const groqMessages = [
    { role: "system", content: system || "" },
    ...messages
  ];

  // Netlify functions time out around 10s on the free tier. Abort a bit
  // before that so we always return valid JSON instead of a hard timeout.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);

  try {
    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${process.env.GROQ_API_KEY}`
      },
      body: JSON.stringify({
        model: "llama-3.3-70b-versatile",
        messages: groqMessages,
        max_tokens: 1000,
        temperature: 0.7
      }),
      signal: controller.signal
    });

    clearTimeout(timeout);

    let data;
    try {
      data = await response.json();
    } catch (parseErr) {
      console.error("Groq returned non-JSON response, status:", response.status);
      return {
        statusCode: 502,
        headers: cors,
        body: JSON.stringify({ error: `Groq API returned an unreadable response (status ${response.status}).` })
      };
    }

    if (!response.ok) {
      console.error("Groq API error:", response.status, data);
      return {
        statusCode: 502,
        headers: cors,
        body: JSON.stringify({ error: data.error?.message || `Groq API error (status ${response.status}).` })
      };
    }

    const reply = data.choices?.[0]?.message?.content;
    if (!reply) {
      console.error("Groq response had no message content:", JSON.stringify(data));
      return {
        statusCode: 502,
        headers: cors,
        body: JSON.stringify({ error: "Groq returned an empty reply." })
      };
    }

    return { statusCode: 200, headers: cors, body: JSON.stringify({ reply }) };
  } catch (err) {
    clearTimeout(timeout);
    const isAbort = err.name === "AbortError";
    console.error("chat.js error:", err);
    return {
      statusCode: isAbort ? 504 : 500,
      headers: cors,
      body: JSON.stringify({ error: isAbort ? "Request to Groq timed out." : err.message })
    };
  }
};
