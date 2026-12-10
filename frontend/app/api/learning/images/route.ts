import { NextResponse } from 'next/server';
import type { LearningImage } from '@/lib/learning-images';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

interface CommonsImageInfo {
  thumburl?: string;
  descriptionurl?: string;
  extmetadata?: {
    Artist?: { value?: string };
    LicenseShortName?: { value?: string };
  };
}

interface CommonsPage {
  pageid?: number;
  title?: string;
  imageinfo?: CommonsImageInfo[];
}

interface CommonsSearchResponse {
  query?: {
    pages?: Record<string, CommonsPage>;
  };
}

function safeCommonsUrl(value: string | undefined): string | null {
  if (!value) return null;

  try {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      (url.hostname !== 'wikimedia.org' && !url.hostname.endsWith('.wikimedia.org'))
    ) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

function cleanMetadata(value: string | undefined, fallback: string): string {
  if (!value) return fallback;
  const cleaned = value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, 120) || fallback;
}

export async function GET(req: Request) {
  const topic = new URL(req.url).searchParams.get('topic')?.trim() ?? '';
  if (topic.length < 2 || topic.length > 160) {
    return NextResponse.json(
      { ok: false, error: 'Informe um assunto entre 2 e 160 caracteres.' },
      { status: 400 }
    );
  }

  const apiUrl = new URL('https://commons.wikimedia.org/w/api.php');
  apiUrl.search = new URLSearchParams({
    action: 'query',
    generator: 'search',
    gsrsearch: topic,
    gsrnamespace: '6',
    gsrlimit: '4',
    prop: 'imageinfo',
    iiprop: 'url|extmetadata',
    iiurlwidth: '640',
    format: 'json',
  }).toString();

  try {
    const response = await fetch(apiUrl, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'JARVISLearning/1.0 (Wikimedia Commons image search)',
      },
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      throw new Error(`Wikimedia Commons respondeu com HTTP ${response.status}`);
    }

    const data = (await response.json()) as CommonsSearchResponse;
    const images: LearningImage[] = Object.values(data.query?.pages ?? {}).flatMap((page) => {
      const imageInfo = page.imageinfo?.[0];
      if (!imageInfo || typeof page.pageid !== 'number') return [];
      const thumbnailUrl = safeCommonsUrl(imageInfo?.thumburl);
      const pageUrl = safeCommonsUrl(imageInfo?.descriptionurl);
      if (!thumbnailUrl || !pageUrl) return [];

      return [
        {
          id: String(page.pageid),
          title: (page.title ?? 'Imagem relacionada').replace(/^File:/, ''),
          thumbnailUrl,
          pageUrl,
          artist: cleanMetadata(imageInfo.extmetadata?.Artist?.value, 'Autor na página de origem'),
          license: cleanMetadata(
            imageInfo.extmetadata?.LicenseShortName?.value,
            'Licença na página de origem'
          ),
        },
      ];
    });

    return NextResponse.json(
      { ok: true, images },
      { headers: { 'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400' } }
    );
  } catch (error) {
    console.error('Falha ao buscar imagens no Wikimedia Commons:', error);
    return NextResponse.json(
      { ok: false, error: 'A busca de imagens está temporariamente indisponível.' },
      { status: 502 }
    );
  }
}
