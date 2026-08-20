import { supabaseAdmin } from "@/integrations/supabase/client.server";

/**
 * Coffre-fort de la clé API provider.
 * La clé brute n'est JAMAIS renvoyée au frontend : elle est chiffrée (AES-GCM)
 * et stockée dans une table inaccessible via l'API publique.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

async function importKey(): Promise<CryptoKey> {
  const raw = process.env["PROVIDER_SECRET_ENC_KEY"];
  if (!raw) throw new Error("Clé de chiffrement serveur absente.");
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(raw));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  bytes.forEach((b) => (binary += String.fromCharCode(b)));
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

export async function storeProviderSecret(providerName: string, apiKey: string, updatedBy: string) {
  const key = await importKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(apiKey));
  await supabaseAdmin.from("provider_secrets").upsert(
    {
      provider_name: providerName,
      cipher_text: toBase64(new Uint8Array(cipher)),
      iv: toBase64(iv),
      updated_by: updatedBy,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "provider_name" },
  );
}

/** Usage strictement serveur. Ne jamais retourner cette valeur au client. */
export async function readProviderSecret(providerName: string): Promise<string | null> {
  const { data } = await supabaseAdmin
    .from("provider_secrets")
    .select("cipher_text, iv")
    .eq("provider_name", providerName)
    .maybeSingle();
  if (!data) return null;
  const key = await importKey();
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(data.iv) },
    key,
    fromBase64(data.cipher_text),
  );
  return decoder.decode(plain);
}

export async function hasProviderSecret(providerName: string): Promise<boolean> {
  const { count } = await supabaseAdmin
    .from("provider_secrets")
    .select("id", { count: "exact", head: true })
    .eq("provider_name", providerName);
  return (count ?? 0) > 0;
}