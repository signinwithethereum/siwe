import { Wallet } from 'ethers'
import { vi } from 'vitest'
import { SiweMessage, SiweErrorType } from './siwe'

const fields = {
  domain: 'example.com',
  address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
  uri: 'https://example.com',
  version: '1',
  chainId: 1,
  nonce: '12345678',
  issuedAt: '2024-02-29T12:00:00Z',
}

const params = {
  signature: '0x',
  domain: fields.domain,
  nonce: fields.nonce,
  uri: fields.uri,
  chainId: fields.chainId,
  time: fields.issuedAt,
}

const invalidTimes = [
  'not-a-date',
  '2024-02-29T12:00:00Z\n ',
  '2024-02-30T12:00:00Z',
  '2024-02-29',
  '2024-02-29T12:00:00',
  '2016-12-31T23:59:60Z',
  '',
  false,
  0,
  null,
  [fields.issuedAt],
]

async function expectTimeError(msg: SiweMessage, input = params) {
  const config = {
    verifyMessage: vi.fn(),
    hashMessage: vi.fn(),
    getAddress: vi.fn(),
    checkContractWalletSignature: vi.fn(),
  }
  const opts = { config, verificationFallback: vi.fn() }
  const type = SiweErrorType.INVALID_TIME_FORMAT
  await expect(msg.verify(input, opts)).rejects.toMatchObject({ type })
  await expect(
    msg.verify(input, { ...opts, strict: true, suppressExceptions: true }),
  ).resolves.toMatchObject({ success: false, error: { type } })
  expect(config.verifyMessage).not.toHaveBeenCalled()
  expect(config.checkContractWalletSignature).not.toHaveBeenCalled()
  expect(opts.verificationFallback).not.toHaveBeenCalled()
}

describe.each(['issuedAt', 'expirationTime', 'notBefore'] as const)(
  '%s',
  (field) => {
    test.each(invalidTimes)(
      'rejects invalid input %j at construction and verification',
      async (value) => {
        expect(() => new SiweMessage({ ...fields, [field]: value })).toThrow()
        const msg = new SiweMessage(fields)
        Object.assign(msg, { [field]: value })
        await expectTimeError(msg)
      },
    )

    test('validates restored instances independently of construction', async () => {
      const restored = Object.assign(
        Object.create(SiweMessage.prototype),
        fields,
        { [field]: 'not-a-date' },
      )
      await expectTimeError(restored)
    })
  },
)

test('issuedAt is required at verification', async () => {
  const msg = new SiweMessage(fields)
  delete msg.issuedAt
  await expectTimeError(msg)
})

test.each(invalidTimes)(
  'rejects an invalid explicit clock %j',
  async (value) => {
    await expectTimeError(new SiweMessage(fields), {
      ...params,
      time: value as string,
    })
  },
)

test('rejects differences between the time fields and the prepared text', async () => {
  const msg = new SiweMessage(fields)
  const different = new SiweMessage({ ...fields, notBefore: fields.issuedAt })
  vi.spyOn(msg, 'prepareMessage').mockReturnValue(different.prepareMessage())
  await expectTimeError(msg)
})

test.each([
  [{ notBefore: '2024-02-29T13:00:00Z' }, SiweErrorType.NOT_YET_VALID_MESSAGE],
  [{ expirationTime: fields.issuedAt }, SiweErrorType.EXPIRED_MESSAGE],
  [{ nonce: '87654321' }, SiweErrorType.NONCE_MISMATCH],
  [{ domain: 'other.example' }, SiweErrorType.DOMAIN_MISMATCH],
] as const)(
  'checks the serialized values when prepareMessage changes %j',
  async (changes, type) => {
    const msg = new SiweMessage(fields)
    vi.spyOn(msg, 'prepareMessage').mockImplementation(() => {
      Object.assign(msg, changes)
      return msg.toMessage()
    })
    const config = {
      verifyMessage: vi.fn(),
      hashMessage: vi.fn(),
      getAddress: vi.fn(),
      checkContractWalletSignature: vi.fn(),
    }
    const verificationFallback = vi.fn()
    await expect(
      msg.verify(params, { config, verificationFallback }),
    ).rejects.toMatchObject({ type })
    expect(config.verifyMessage).not.toHaveBeenCalled()
    expect(config.checkContractWalletSignature).not.toHaveBeenCalled()
    expect(verificationFallback).not.toHaveBeenCalled()
  },
)

test.each(['nonce', 'domain', 'resources'])(
  'rejects a mismatched %s in the prepared text',
  async (field) => {
    const msg = new SiweMessage(fields)
    const values = {
      nonce: '87654321',
      domain: 'other.example',
      resources: ['https://example.com/resource'],
    }
    const different = new SiweMessage({ ...fields, [field]: values[field] })
    vi.spyOn(msg, 'prepareMessage').mockReturnValue(different.prepareMessage())
    await expect(msg.verify(params)).rejects.toMatchObject({
      type: SiweErrorType.MALFORMED_MESSAGE,
    })
  },
)

test('uses the same signed bytes for both signature checks', async () => {
  const msg = new SiweMessage(fields)
  const text = msg.prepareMessage()
  const prepare = vi.spyOn(msg, 'prepareMessage')
  const config = {
    verifyMessage: vi.fn(() => ''),
    getAddress: vi.fn(),
    hashMessage: vi.fn(),
    checkContractWalletSignature: vi.fn(async () => true),
  }
  await expect(msg.verify(params, { config })).resolves.toMatchObject({
    success: true,
  })
  expect(prepare).toHaveBeenCalledTimes(1)
  expect(config.verifyMessage).toHaveBeenCalledWith(text, params.signature)
  expect(config.checkContractWalletSignature).toHaveBeenCalledWith(
    fields.address,
    text,
    params.signature,
    fields.chainId,
  )
})

test('signed interval includes its start and excludes its end across offsets', async () => {
  const wallet = Wallet.createRandom()
  const msg = new SiweMessage({
    ...fields,
    address: wallet.address,
    notBefore: '2024-02-29T13:00:00.000+01:00',
    expirationTime: '2024-02-29T07:00:00.001-05:00',
  })
  const signature = await wallet.signMessage(msg.prepareMessage())
  await expect(msg.verify({ ...params, signature })).resolves.toMatchObject({
    success: true,
  })
  await expect(
    msg.verify({ ...params, signature, time: '2024-02-29T12:00:00.001Z' }),
  ).rejects.toMatchObject({ type: SiweErrorType.EXPIRED_MESSAGE })
})

test('preserves fractional seconds and lowercase time delimiters in signed messages', async () => {
  const wallet = Wallet.createRandom()
  const msg = new SiweMessage({
    ...fields,
    address: wallet.address,
    notBefore: '2024-02-29t12:00:00.000100z',
    expirationTime: '2024-02-29T13:00:00.0002+01:00',
  })
  const signature = await wallet.signMessage(msg.prepareMessage())
  const verify = (time: string) => msg.verify({ ...params, signature, time })
  await expect(verify('2024-02-29T12:00:00.0000999Z')).rejects.toMatchObject({
    type: SiweErrorType.NOT_YET_VALID_MESSAGE,
  })
  await expect(verify('2024-02-29T12:00:00.0001Z')).resolves.toMatchObject({
    success: true,
  })
  await expect(verify('2024-02-29T12:00:00.000200Z')).rejects.toMatchObject({
    type: SiweErrorType.EXPIRED_MESSAGE,
  })
})

test('does not return changed timestamps as verified after an async wallet check', async () => {
  const msg = new SiweMessage(fields)
  const config = {
    verifyMessage: async () => {
      msg.expirationTime = '2025-01-01T00:00:00Z'
      return fields.address
    },
    getAddress: vi.fn(),
    hashMessage: vi.fn(),
  }
  await expect(
    msg.verify(params, { config, suppressExceptions: true }),
  ).resolves.toMatchObject({
    success: false,
    error: { type: SiweErrorType.INVALID_TIME_FORMAT },
  })
})
