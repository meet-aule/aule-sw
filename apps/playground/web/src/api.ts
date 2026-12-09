export async function call(path: string, body?: unknown) {
  const response = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(answer.error ?? "failed");
  return answer;
}

/** Writes the message line: an error unless `tone` is "info"; nothing hides it. */
export function say(text: string, tone = "error") {
  const message = document.getElementById("message");
  if (!message) return;
  message.textContent = text;
  message.hidden = !text;
  message.dataset.tone = tone;
}
