/**
 * Gemini Flash API wrapper for doodle-skills
 * All AI calls go through here — single model, single provider
 */

import { getGeminiApiKey } from "./config";

const MODEL = "gemini-3-flash-preview";
const BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models";

interface GeminiPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
  fileData?: { mimeType: string; fileUri: string };
}

interface GenerateOptions {
  parts: GeminiPart[];
  maxOutputTokens?: number;
  temperature?: number;
}

/** Call Gemini generateContent with retry */
export async function generate(opts: GenerateOptions): Promise<string> {
  const apiKey = getGeminiApiKey();
  const maxRetries = 3;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(
        `${BASE_URL}/${MODEL}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: opts.parts }],
            generationConfig: {
              maxOutputTokens: opts.maxOutputTokens ?? 65536,
              temperature: opts.temperature ?? 0.1,
            },
          }),
        }
      );

      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        const msg = (err as any).error?.message || `HTTP ${response.status}`;
        if (response.status >= 500 || response.status === 429) {
          lastError = new Error(msg);
          if (attempt < maxRetries) {
            const delay = Math.pow(2, attempt) * 1000;
            console.error(`  [retry ${attempt}/${maxRetries}] ${msg}, waiting ${delay}ms...`);
            await Bun.sleep(delay);
            continue;
          }
        }
        throw new Error(msg);
      }

      const data = await response.json();
      const text = (data as any).candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) throw new Error("Empty response from Gemini");
      return text.trim();
    } catch (e: any) {
      lastError = e;
      if (attempt < maxRetries && e.message?.includes("fetch")) {
        await Bun.sleep(Math.pow(2, attempt) * 1000);
        continue;
      }
      throw e;
    }
  }
  throw lastError || new Error("All retries failed");
}

/** Text-only generation */
export async function generateText(prompt: string, opts?: { maxTokens?: number; temperature?: number }): Promise<string> {
  return generate({
    parts: [{ text: prompt }],
    maxOutputTokens: opts?.maxTokens,
    temperature: opts?.temperature,
  });
}

/** Upload large file via Gemini Files API, return file URI */
export async function uploadFile(
  data: Uint8Array,
  mimeType: string,
  displayName: string
): Promise<{ uri: string; name: string }> {
  const apiKey = getGeminiApiKey();

  // Start resumable upload
  const startRes = await fetch(
    `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${apiKey}`,
    {
      method: "POST",
      headers: {
        "X-Goog-Upload-Protocol": "resumable",
        "X-Goog-Upload-Command": "start",
        "X-Goog-Upload-Header-Content-Length": data.length.toString(),
        "X-Goog-Upload-Header-Content-Type": mimeType,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ file: { displayName } }),
    }
  );

  if (!startRes.ok) throw new Error(`Upload start failed: ${startRes.status}`);
  const uploadUrl = startRes.headers.get("X-Goog-Upload-URL");
  if (!uploadUrl) throw new Error("No upload URL returned");

  // Upload file
  const uploadRes = await fetch(uploadUrl, {
    method: "POST",
    headers: {
      "X-Goog-Upload-Command": "upload, finalize",
      "X-Goog-Upload-Offset": "0",
      "Content-Type": mimeType,
    },
    body: data,
  });

  if (!uploadRes.ok) throw new Error(`Upload failed: ${uploadRes.status}`);
  const fileInfo = (await uploadRes.json()) as any;
  const fileUri = fileInfo.file?.uri;
  const fileName = fileInfo.file?.name;
  if (!fileUri) throw new Error("No file URI returned");

  // Wait for processing
  let state = fileInfo.file?.state;
  while (state === "PROCESSING") {
    await Bun.sleep(3000);
    const checkRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/${fileName}?key=${apiKey}`
    );
    const checkData = (await checkRes.json()) as any;
    state = checkData.state;
  }
  if (state === "FAILED") throw new Error("File processing failed");

  return { uri: fileUri, name: fileName };
}

/** Delete an uploaded file */
export async function deleteFile(fileName: string): Promise<void> {
  const apiKey = getGeminiApiKey();
  try {
    await fetch(
      `https://generativelanguage.googleapis.com/v1beta/${fileName}?key=${apiKey}`,
      { method: "DELETE" }
    );
  } catch {
    // Ignore cleanup errors
  }
}

/** Clean LLM output — strip code block wrappers */
export function cleanOutput(text: string): string {
  let c = text.trim();
  if (c.startsWith("```markdown")) c = c.slice(11).trim();
  else if (c.startsWith("```")) c = c.slice(3).trim();
  if (c.endsWith("```")) c = c.slice(0, -3).trim();
  return c;
}
