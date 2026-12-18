import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { Product } from './products';
import { SiteSettings } from './settings';

const FALLBACK_SUPABASE_URL = 'https://fcerrorhqphaggnqyyiu.supabase.co';
const FALLBACK_SUPABASE_KEY = 'sb_publishable_dRMbXNN3PaDsQYZXRh4axw_YwyfO5wF';

const supabaseUrl = (
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  process.env.SUPABASE_URL ||
  FALLBACK_SUPABASE_URL
).trim();

const supabaseKey = (
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  FALLBACK_SUPABASE_KEY
).trim();

if (!supabaseKey) {
  console.error("CRITICAL: No Supabase key found! Set SUPABASE_SERVICE_ROLE_KEY in your environment variables.");
} else if (!supabaseKey.startsWith('eyJ') && !supabaseKey.startsWith('sb_')) {
  console.error(
    `CRITICAL: Supabase key looks invalid (starts with "${supabaseKey.substring(0, 10)}..."). ` +
    `It should start with "eyJ" or "sb_". Get the correct key from Supabase Dashboard → Settings → API.`
  );
}

const noStoreFetch = (url: RequestInfo | URL, options: RequestInit = {}) =>
  fetch(url, { ...options, cache: 'no-store' });

export const supabase: SupabaseClient = createClient(supabaseUrl, supabaseKey, {
  global: { fetch: noStoreFetch },
});

const fallbackSupabase: SupabaseClient = createClient(FALLBACK_SUPABASE_URL, FALLBACK_SUPABASE_KEY, {
  global: { fetch: noStoreFetch },
});

function isAuthKeyError(error: any): boolean {
  const msg = String(error?.message || error || '').toLowerCase();
  return (
    msg.includes('api key') ||
    msg.includes('unregistered') ||
    msg.includes('jwt') ||
    msg.includes('invalid key')
  );
}

async function runWithFallback<T extends { error: any }>(
  op: (client: SupabaseClient) => Promise<T>
): Promise<T> {
  const res = await op(supabase);
  if (res.error && isAuthKeyError(res.error) && (supabaseUrl !== FALLBACK_SUPABASE_URL || supabaseKey !== FALLBACK_SUPABASE_KEY)) {
    console.warn("Primary Supabase env key failed with auth error, retrying with verified fallback key...");
    return await op(fallbackSupabase);
  }
  return res;
}

let lastSupabaseError: string | null = null;
export function getLastSupabaseError(): string | null {
  return lastSupabaseError;
}

export async function fetchProductsFromSupabase(): Promise<Product[] | null> {
  try {
    const { data, error } = await runWithFallback(async (client) =>
      await client
        .from('products')
        .select('*')
        .order('created_at', { ascending: false })
    );

    if (error || !data) {
      console.error("Supabase products fetch error:", error?.message || error, "code:", error?.code);
      return null;
    }

    return data.map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category || 'ذكاء اصطناعي',
      price: String(p.price),
      originalPrice: p.original_price ? String(p.original_price) : undefined,
      stockQuantity: p.stock_quantity ?? 999,
      billingPeriod: p.billing_period || 'شهرياً',
      description: p.description,
      features: Array.isArray(p.features) ? p.features : typeof p.features === 'string' ? JSON.parse(p.features) : [],
      badge: p.badge || undefined,
      popular: Boolean(p.popular),
      imageUrl: p.image_url || undefined,
      iconType: p.icon_type || 'custom',
      whatsappMsg: p.whatsapp_msg || undefined,
      active: p.active !== false,
      createdAt: p.created_at || new Date().toISOString(),
      updatedAt: p.updated_at || new Date().toISOString(),
    }));
  } catch (e) {
    console.warn("Supabase products fetch exception:", e);
    return null;
  }
}

export async function saveProductToSupabase(product: Product): Promise<boolean> {
  lastSupabaseError = null;
  try {
    // Prevent giant base64 images from exhausting Supabase egress quota
    if (product.imageUrl && product.imageUrl.startsWith('data:image/') && product.imageUrl.length > 65000) {
      lastSupabaseError = 'حجم الصورة كبير جداً. يرجى اختيار صورة من الصور الجاهزة بالأسفل أو رابط صورة مباشر لتجنب استهلاك باقة Supabase.';
      return false;
    }

    const payload = {
      id: product.id,
      name: product.name,
      category: product.category,
      price: product.price,
      original_price: product.originalPrice || null,
      stock_quantity: (product as any).stockQuantity ?? 999,
      billing_period: product.billingPeriod,
      description: product.description,
      features: Array.isArray(product.features) ? product.features : typeof product.features === 'string' ? JSON.parse(product.features) : [],
      badge: product.badge || null,
      popular: product.popular || false,
      image_url: product.imageUrl || null,
      icon_type: product.iconType || 'custom',
      whatsapp_msg: product.whatsappMsg || null,
      active: product.active !== false,
      updated_at: new Date().toISOString(),
    };

    const { error } = await runWithFallback(async (client) =>
      await client.from('products').upsert(payload, { onConflict: 'id' })
    );
    if (error) {
      lastSupabaseError = `${error.message}${error.code ? ` (code: ${error.code})` : ''}`;
      console.error("Supabase product upsert error:", error?.message, "code:", error?.code, "detail:", error?.details);
      return false;
    }
    return true;
  } catch (e: any) {
    lastSupabaseError = e?.message || String(e);
    console.warn("Supabase product upsert exception:", e);
    return false;
  }
}

export async function deleteProductFromSupabase(id: string): Promise<boolean> {
  lastSupabaseError = null;
  try {
    const { error } = await runWithFallback(async (client) =>
      await client.from('products').delete().eq('id', id)
    );
    if (error) {
      lastSupabaseError = `${error.message}${error.code ? ` (code: ${error.code})` : ''}`;
      console.error("Supabase product delete error:", error?.message, "code:", error?.code);
      return false;
    }
    return true;
  } catch (e: any) {
    lastSupabaseError = e?.message || String(e);
    console.warn("Supabase product delete exception:", e);
    return false;
  }
}

export async function fetchSettingsFromSupabase(): Promise<SiteSettings | null> {
  try {
    const { data, error } = await runWithFallback(async (client) =>
      await client
        .from('site_settings')
        .select('*')
        .eq('id', 'default')
        .single()
    );

    if (error || !data) return null;

    return {
      whatsappNumber: data.whatsapp_number || '201021510826',
      facebookUrl: data.facebook_url || 'https://www.facebook.com/share/1NbRrA56uz/',
      usdToEgpRate: data.usd_to_egp_rate ? Number(data.usd_to_egp_rate) : 50,
      updatedAt: data.updated_at || new Date().toISOString(),
    };
  } catch (e) {
    return null;
  }
}

export async function saveSettingsToSupabase(settings: SiteSettings): Promise<boolean> {
  lastSupabaseError = null;
  try {
    const payload = {
      id: 'default',
      whatsapp_number: settings.whatsappNumber,
      facebook_url: settings.facebookUrl,
      usd_to_egp_rate: settings.usdToEgpRate || 50,
      updated_at: new Date().toISOString(),
    };

    const { error } = await runWithFallback(async (client) =>
      await client.from('site_settings').upsert(payload, { onConflict: 'id' })
    );
    if (error) {
      lastSupabaseError = `${error.message}${error.code ? ` (code: ${error.code})` : ''}`;
      console.error("Supabase settings upsert error:", error?.message, "code:", error?.code, "detail:", error?.details);
      return false;
    }
    return true;
  } catch (e: any) {
    lastSupabaseError = e?.message || String(e);
    return false;
  }
}

export async function uploadImageToSupabaseStorage(
  fileBuffer: Buffer,
  fileName: string,
  mimeType: string
): Promise<string | null> {
  try {
    const bucketName = process.env.SUPABASE_STORAGE_BUCKET || 'product-images';
    const cleanFileName = `${Date.now()}_${fileName.replace(/[^a-zA-Z0-9._-]/g, '')}`;

    const uploadOp = async (client: SupabaseClient) =>
      await client.storage
        .from(bucketName)
        .upload(cleanFileName, fileBuffer, {
          contentType: mimeType,
          upsert: true,
        });

    let activeClient = supabase;
    let res = await uploadOp(activeClient);
    if (res.error && isAuthKeyError(res.error) && (supabaseUrl !== FALLBACK_SUPABASE_URL || supabaseKey !== FALLBACK_SUPABASE_KEY)) {
      console.warn("Primary Supabase env key failed during storage upload, retrying with fallback key...");
      activeClient = fallbackSupabase;
      res = await uploadOp(activeClient);
    }

    if (res.error) {
      console.warn("Supabase Storage upload error:", res.error);
      return null;
    }

    const { data: publicUrlData } = activeClient.storage
      .from(bucketName)
      .getPublicUrl(cleanFileName);

    return publicUrlData.publicUrl || null;
  } catch (e) {
    console.warn("Supabase Storage upload exception:", e);
    return null;
  }
}
