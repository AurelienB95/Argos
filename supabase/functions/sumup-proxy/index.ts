// Supabase Edge Function: sumup-proxy
// Proxy serverless pour contourner le CORS sur GitHub Pages et garder la clé SumUp côté serveur.
// Déploiement :
//   supabase secrets set SUMUP_API_KEY="sup_sk_..."
//   supabase secrets set SUMUP_MERCHANT_CODE="M1A2B3C4"   # optionnel
//   supabase functions deploy sumup-proxy
// (Si vous utilisez une nouvelle clé sb_publishable_..., déployez avec --no-verify-jwt
//  et définissez éventuellement ALLOWED_ORIGIN="https://votre-user.github.io")

const SUMUP_ORIGIN = 'https://api.sumup.com';
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 100;
const DEFAULT_MAX_PAGES = 5;
const MAX_PAGES_HARD_CAP = 20;

interface SumUpLink {
  rel?: string;
  href?: string;
}

interface SumUpHistoryPayload {
  items?: unknown[];
  links?: SumUpLink[];
}

function getCorsHeaders(req: Request): Record<string, string> {
  const configuredOrigin = Deno.env.get('ALLOWED_ORIGIN')?.trim();
  const requestOrigin = req.headers.get('origin') ?? '';
  const allowOrigin = configuredOrigin
    ? requestOrigin === configuredOrigin
      ? configuredOrigin
      : configuredOrigin
    : '*';

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Content-Type': 'application/json; charset=utf-8',
  };
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  corsHeaders: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: corsHeaders,
  });
}

function clampInt(raw: string | null, fallback: number, min: number, max: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function isValidIsoDate(raw: string | null): raw is string {
  if (!raw) return false;
  const date = new Date(raw);
  return !Number.isNaN(date.getTime());
}

function resolveNextUrl(currentUrl: string, nextHref: string): string | null {
  const trimmed = nextHref.trim();
  if (!trimmed) return null;

  try {
    let resolved: URL;
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      resolved = new URL(trimmed);
    } else if (trimmed.startsWith('/')) {
      resolved = new URL(trimmed, SUMUP_ORIGIN);
    } else if (trimmed.startsWith('?')) {
      const base = new URL(currentUrl);
      resolved = new URL(`${base.origin}${base.pathname}${trimmed}`);
    } else {
      const base = new URL(currentUrl);
      resolved = new URL(`${base.origin}${base.pathname}?${trimmed}`);
    }

    // Protection SSRF : n'autorise que api.sumup.com en HTTPS
    if (resolved.origin !== SUMUP_ORIGIN) {
      return null;
    }
    return resolved.toString();
  } catch {
    return null;
  }
}

function extractItemsAndNext(payload: unknown): { items: unknown[]; nextHref: string | null } {
  if (Array.isArray(payload)) {
    return { items: payload, nextHref: null };
  }
  if (typeof payload !== 'object' || payload === null) {
    return { items: [], nextHref: null };
  }
  const typed = payload as SumUpHistoryPayload;
  const items = Array.isArray(typed.items) ? typed.items : [];
  const nextLink = Array.isArray(typed.links)
    ? typed.links.find((link) => link?.rel === 'next' && typeof link?.href === 'string')
    : undefined;
  return {
    items,
    nextHref: nextLink?.href?.trim() || null,
  };
}

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Méthode non autorisée.' }, 405, corsHeaders);
  }

  const sumupApiKey = Deno.env.get('SUMUP_API_KEY')?.trim();
  if (!sumupApiKey) {
    return jsonResponse(
      {
        ok: false,
        error:
          'Secret SUMUP_API_KEY manquant dans Supabase. Exécutez : supabase secrets set SUMUP_API_KEY="sup_sk_..."',
      },
      500,
      corsHeaders
    );
  }

  const reqUrl = new URL(req.url);
  let merchantCode =
    reqUrl.searchParams.get('merchant_code')?.trim() ||
    Deno.env.get('SUMUP_MERCHANT_CODE')?.trim() ||
    '';
  let limitParam = reqUrl.searchParams.get('limit');
  let orderParam = reqUrl.searchParams.get('order');
  let oldestTime = reqUrl.searchParams.get('oldest_time')?.trim() || null;
  let newestTime = reqUrl.searchParams.get('newest_time')?.trim() || null;
  let maxPagesParam = reqUrl.searchParams.get('max_pages');

  if (req.method === 'POST') {
    try {
      const body = (await req.json()) as Record<string, unknown>;
      if (typeof body.merchant_code === 'string' && body.merchant_code.trim()) {
        merchantCode = body.merchant_code.trim();
      }
      if (body.limit !== undefined) limitParam = String(body.limit);
      if (typeof body.order === 'string') orderParam = body.order;
      if (typeof body.oldest_time === 'string' && body.oldest_time.trim()) {
        oldestTime = body.oldest_time.trim();
      }
      if (typeof body.newest_time === 'string' && body.newest_time.trim()) {
        newestTime = body.newest_time.trim();
      }
      if (body.max_pages !== undefined) maxPagesParam = String(body.max_pages);
    } catch {
      // Ignore empty/invalid JSON body and keep query params
    }
  }

  const limit = clampInt(limitParam, DEFAULT_LIMIT, 1, MAX_LIMIT);
  const maxPages = clampInt(maxPagesParam, DEFAULT_MAX_PAGES, 1, MAX_PAGES_HARD_CAP);
  const order = orderParam === 'ascending' ? 'ascending' : 'descending';

  if (oldestTime && !isValidIsoDate(oldestTime)) {
    return jsonResponse({ ok: false, error: 'Paramètre oldest_time invalide (ISO 8601 attendu).' }, 400, corsHeaders);
  }
  if (newestTime && !isValidIsoDate(newestTime)) {
    return jsonResponse({ ok: false, error: 'Paramètre newest_time invalide (ISO 8601 attendu).' }, 400, corsHeaders);
  }

  const baseParams = new URLSearchParams({
    limit: String(limit),
    order,
  });
  if (oldestTime) baseParams.set('oldest_time', new Date(oldestTime).toISOString());
  if (newestTime) baseParams.set('newest_time', new Date(newestTime).toISOString());

  const endpointPath = merchantCode
    ? `/v2.1/merchants/${encodeURIComponent(merchantCode)}/transactions/history`
    : '/v0.1/me/transactions/history';

  let nextUrl: string | null = `${SUMUP_ORIGIN}${endpointPath}?${baseParams.toString()}`;
  const allItems: unknown[] = [];
  const seenUrls = new Set<string>();
  let pagesFetched = 0;

  while (nextUrl && pagesFetched < maxPages) {
    if (seenUrls.has(nextUrl)) {
      nextUrl = null;
      break;
    }
    seenUrls.add(nextUrl);

    let sumupResp: Response;
    try {
      sumupResp = await fetch(nextUrl, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${sumupApiKey}`,
          Accept: 'application/json',
        },
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Erreur réseau';
      return jsonResponse(
        { ok: false, error: `Impossible de joindre l’API SumUp : ${detail}` },
        502,
        corsHeaders
      );
    }

    if (!sumupResp.ok) {
      let detail = '';
      try {
        const errText = await sumupResp.text();
        detail = errText.slice(0, 300);
      } catch {
        // ignore body read error
      }
      return jsonResponse(
        {
          ok: false,
          status: sumupResp.status,
          error: `Erreur API SumUp (HTTP ${sumupResp.status})${detail ? ` : ${detail}` : ''}`,
        },
        sumupResp.status === 401 || sumupResp.status === 403 ? sumupResp.status : 502,
        corsHeaders
      );
    }

    let payload: unknown;
    try {
      payload = await sumupResp.json();
    } catch {
      return jsonResponse(
        { ok: false, error: 'Réponse SumUp illisible (JSON invalide).' },
        502,
        corsHeaders
      );
    }

    const { items, nextHref } = extractItemsAndNext(payload);
    allItems.push(...items);
    pagesFetched += 1;

    nextUrl = nextHref ? resolveNextUrl(nextUrl, nextHref) : null;
  }

  return jsonResponse(
    {
      ok: true,
      endpoint: endpointPath,
      items: allItems,
      pagesFetched,
      hasMore: Boolean(nextUrl),
    },
    200,
    corsHeaders
  );
});
