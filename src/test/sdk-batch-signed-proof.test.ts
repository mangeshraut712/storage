import { createRequire } from 'node:module'
import path from 'node:path'
import { Readable } from 'node:stream'
import { verifyJWT } from '@internal/auth'
import app from '../app'
import { getConfig } from '../config'
import { ImageRenderer } from '../storage/renderer'
import { useMockObject } from './common'

const { StorageClient } = createRequire(__filename)(process.env.STORAGE_SDK_CJS!)
useMockObject()

it('built SDK crosses HTTP and real RLS database into signed rendering', async () => {
  const server = app()
  const address = await server.listen({ port: 0, host: '127.0.0.1' })
  try {
    const client = new StorageClient(address, { Authorization: `Bearer ${process.env.AUTHENTICATED_KEY}` })
    const paths = ['authenticated/casestudy.png', 'authenticated/missing-batch-sdk.png']
    const result = await client.from('bucket2').createSignedUrls(paths, 60, {
      transform: { width: 100, height: 100, resize: 'contain' }, download: 'cat.png', cacheNonce: 'proof',
    })
    expect(result.error).toBeNull()
    expect(result.data).toHaveLength(2)
    expect(result.data[0].error).toBeNull()
    const signed = new URL(result.data[0].signedUrl)
    expect(signed.pathname).toBe('/render/image/sign/bucket2/authenticated/casestudy.png')
    expect(signed.searchParams.get('download')).toBe('cat.png')
    expect(signed.searchParams.get('cacheNonce')).toBe('proof')
    const payload = await verifyJWT(signed.searchParams.get('token')!, getConfig().jwtSecret)
    expect(payload).toMatchObject({ url: 'bucket2/authenticated/casestudy.png', scope: 'download',
      transformations: 'height:100,width:100,resize:contain' })
    expect(result.data[1].signedUrl).toBeNull()
    expect(result.data[1].error).toBeTruthy()

    const get = vi.fn().mockResolvedValue({ data: Readable.from(['image']), status: 200,
      headers: { 'content-length': '5', 'content-type': 'image/png' } })
    vi.spyOn(ImageRenderer.prototype, 'getClient').mockReturnValue({ get } as never)
    signed.searchParams.set('width', '900')
    const rendered = await fetch(signed)
    expect(rendered.status).toBe(200)
    expect(await rendered.text()).toBe('image')
    expect(get).toHaveBeenCalledWith(
      `/public/height:100/width:100/resizing_type:fit/plain/local:///${path.resolve('data/sadcat.jpg')}`,
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    const anon = new StorageClient(address, { Authorization: `Bearer ${process.env.ANON_KEY}` })
    const denied = await anon.from('bucket2').createSignedUrls([paths[0]], 60, { transform: { width: 100 } })
    expect(denied.error).toBeNull()
    expect(denied.data[0].signedUrl).toBeNull()
    expect(denied.data[0].error).toBeTruthy()
  } finally {
    await server.close()
  }
})
