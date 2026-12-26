// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/api/client';

describe('api client (@hey-api/client-fetch)', () => {
  const mockFetch = vi.fn<typeof fetch>();

  beforeEach(() => {
    mockFetch.mockReset();
    vi.stubGlobal('fetch', mockFetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('calls GET /api/v1/server-info and returns parsed ServerInfo', async () => {
    const info = {
      name: 'nana',
      version: '0.1.0',
      archivesPerPage: 30,
      serverTracksProgress: true,
      totalArchives: 12,
      totalPagesRead: 345,
    };
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify(info), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const result = await api.getInfo();

    expect(result).toEqual(info);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const req = mockFetch.mock.calls[0][0] as Request;
    expect(req.method).toBe('GET');
    expect(new URL(req.url).pathname).toBe('/api/v1/server-info');
  });

  it('serializes search params, maps sort names, and omits falsy boolean flags', async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ items: [], total: 0, offset: 10, limit: 20 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    await api.search({
      start: 10,
      length: 20,
      sortby: 'lastread',
      order: 'desc',
      newonly: true,
      favoriteonly: false,
      untaggedonly: false,
      hidecompleted: false,
      includehiddentags: false,
    });

    const req = mockFetch.mock.calls[0][0] as Request;
    const url = new URL(req.url);
    expect(req.method).toBe('GET');
    expect(url.pathname).toBe('/api/v1/archives');
    expect(url.searchParams.get('offset')).toBe('10');
    expect(url.searchParams.get('limit')).toBe('20');
    expect(url.searchParams.get('sort')).toBe('lastRead');
    expect(url.searchParams.get('order')).toBe('desc');
    expect(url.searchParams.get('newOnly')).toBe('true');
    expect(url.searchParams.has('favoriteOnly')).toBe(false);
    expect(url.searchParams.has('untaggedOnly')).toBe(false);
    expect(url.searchParams.has('hideCompleted')).toBe(false);
    expect(url.searchParams.has('includeHiddenTags')).toBe(false);
  });

  it('splits comma-separated tags on updateArchive and sends [] when tags is empty string', async () => {
    mockFetch
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'arc-1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'arc-1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

    await api.updateArchive('arc-1', {
      title: 'Sample',
      tags: 'artist:example, genre:action',
    });

    const req1 = mockFetch.mock.calls[0][0] as Request;
    expect(req1.method).toBe('PATCH');
    expect(new URL(req1.url).pathname).toBe('/api/v1/archives/arc-1');
    expect(req1.headers.get('Content-Type')).toBe('application/json');
    expect(await req1.json()).toEqual({
      title: 'Sample',
      tags: ['artist:example', 'genre:action'],
    });

    await api.updateArchive('arc-1', { tags: '' });

    const req2 = mockFetch.mock.calls[1][0] as Request;
    expect(req2.method).toBe('PATCH');
    expect(await req2.json()).toEqual({ tags: [] });
  });

  it('returns undefined on 204 No Content responses from deleteArchive', async () => {
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 204 }));

    const result = await api.deleteArchive('arc-1');

    expect(result).toBeUndefined();
    const req = mockFetch.mock.calls[0][0] as Request;
    expect(req.method).toBe('DELETE');
    expect(new URL(req.url).pathname).toBe('/api/v1/archives/arc-1');
  });

  it('throws ApiError with code and detail for application/problem+json responses', async () => {
    const problem = {
      code: 'archive_not_found',
      detail: 'Archive not found',
      status: 404,
    };
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify(problem), {
        status: 404,
        headers: { 'Content-Type': 'application/problem+json' },
      })
    );

    await expect(api.getArchive('missing-id')).rejects.toMatchObject({
      name: 'Error',
      status: 404,
      code: 'archive_not_found',
      message: 'Archive not found',
      payload: problem,
    });

    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify(problem), {
        status: 404,
        headers: { 'Content-Type': 'application/problem+json' },
      })
    );
    await expect(api.getArchive('missing-id')).rejects.toBeInstanceOf(ApiError);
  });

  it('throws ApiError with fallback message for non-JSON error responses', async () => {
    mockFetch.mockResolvedValueOnce(
      new Response('internal failure', {
        status: 500,
        headers: { 'Content-Type': 'text/plain' },
      })
    );

    try {
      await api.getInfo();
      expect.fail('Expected ApiError to be thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      const apiErr = err as ApiError;
      expect(apiErr.status).toBe(500);
      expect(apiErr.code).toBeUndefined();
      expect(apiErr.message.length).toBeGreaterThan(0);
    }
  });

  it('rethrows network errors when fetch rejects', async () => {
    const networkErr = new TypeError('Failed to fetch');
    mockFetch.mockRejectedValueOnce(networkErr);

    await expect(api.getInfo()).rejects.toBe(networkErr);
  });
});
