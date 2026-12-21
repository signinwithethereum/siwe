import {
  ParsedMessage,
  classifyAddressCase,
  isValidISO8601Date,
  parseIntegerNumber,
  toChecksumAddress,
} from '@signinwithethereum/siwe-parser'

import type { SiweConfig } from './config'
import { getGlobalConfig } from './config'

import {
  SiweError,
  SiweErrorType,
  SiweResponse,
  VerifyOpts,
  VerifyOptsKeys,
  VerifyParams,
  VerifyParamsKeys,
} from './types'
import {
  ChainIdMismatchError,
  checkContractWalletSignature,
  checkInvalidKeys,
} from './utils'

/** Wrap an unknown caught value in a SiweError, preserving it if already one. */
function wrapError(e: unknown, fallbackType: SiweErrorType): SiweError {
  if (e instanceof SiweError) return e
  return new SiweError(
    fallbackType,
    undefined,
    e instanceof Error ? e.message : String(e),
  )
}

interface Timestamp {
  text: string
  milliseconds: number
  remainder: string
}

function parseTimestamp(field: string, value: unknown): Timestamp {
  if (typeof value === 'string' && isValidISO8601Date(value)) {
    const milliseconds = Date.parse(value)
    if (Number.isFinite(milliseconds)) {
      // RFC 3339 permits more fractional digits than Date retains.
      const remainder = /\.\d{3}(\d+)/.exec(value)?.[1] ?? ''
      return { text: value, milliseconds, remainder }
    }
  }
  throw new SiweError(
    SiweErrorType.INVALID_TIME_FORMAT,
    `valid RFC 3339 ${field}`,
    typeof value === 'string' ? value : typeof value,
  )
}

function before(a: Timestamp, b: Timestamp): boolean {
  if (a.milliseconds !== b.milliseconds) return a.milliseconds < b.milliseconds
  const width = Math.max(a.remainder.length, b.remainder.length)
  return a.remainder.padEnd(width, '0') < b.remainder.padEnd(width, '0')
}

function parseMessageTimes(
  message: Pick<SiweMessage, 'issuedAt' | 'expirationTime' | 'notBefore'>,
) {
  parseTimestamp('issuedAt', message.issuedAt)
  const expires =
    message.expirationTime === undefined
      ? undefined
      : parseTimestamp('expirationTime', message.expirationTime)
  const start =
    message.notBefore === undefined
      ? undefined
      : parseTimestamp('notBefore', message.notBefore)

  return { expires, start }
}

function parseForVerification(
  message: SiweMessage,
  text: string,
): ParsedMessage {
  try {
    return new ParsedMessage(text)
  } catch (error) {
    // Preserve INVALID_TIME_FORMAT when a malformed timestamp prevents parsing.
    parseMessageTimes(message)
    throw error
  }
}

function checkTimes(message: ParsedMessage, time: string | undefined): void {
  const now = parseTimestamp(
    'time',
    time === undefined ? new Date().toISOString() : time,
  )
  const { expires, start } = parseMessageTimes(message)

  if (expires && !before(now, expires)) {
    throw new SiweError(
      SiweErrorType.EXPIRED_MESSAGE,
      `${now.text} < ${expires.text}`,
      `${now.text} >= ${expires.text}`,
    )
  }
  if (start && before(now, start)) {
    throw new SiweError(
      SiweErrorType.NOT_YET_VALID_MESSAGE,
      `${now.text} >= ${start.text}`,
      `${now.text} < ${start.text}`,
    )
  }
}

// A valid serialization must have the same field boundaries as the input.
function fieldMismatch(
  message: SiweMessage,
  parsed: ParsedMessage,
): SiweError | undefined {
  for (const field of ['issuedAt', 'expirationTime', 'notBefore'] as const) {
    if (message[field] !== parsed[field]) {
      return new SiweError(SiweErrorType.INVALID_TIME_FORMAT, field)
    }
  }
  for (const field of [
    'scheme',
    'domain',
    'address',
    'statement',
    'uri',
    'version',
    'chainId',
    'nonce',
    'requestId',
  ] as const) {
    if (message[field] !== parsed[field]) {
      return new SiweError(SiweErrorType.MALFORMED_MESSAGE, field)
    }
  }
  if (
    message.resources?.length !== parsed.resources?.length ||
    parsed.resources?.some((uri, i) => uri !== message.resources?.[i])
  ) {
    return new SiweError(SiweErrorType.MALFORMED_MESSAGE, 'resources')
  }
}

/**
 * Resolve the SiweConfig to use for verification.
 * Priority: opts.config > global config > auto-detect ethers (with opts.provider for backward compat).
 */
async function resolveConfig(opts: VerifyOpts): Promise<SiweConfig> {
  if (opts.config) {
    return opts.config
  }

  const { provider } = opts

  const global = getGlobalConfig()
  if (global) {
    // If a legacy provider was passed alongside global config, create an ethers
    // config with that provider for EIP-1271 support
    if (provider && !global.checkContractWalletSignature) {
      const { tryAutoDetectEthers } = await import('./ethersCompat')
      const ethersConfig = await tryAutoDetectEthers(provider)
      if (ethersConfig) {
        return {
          ...global,
          checkContractWalletSignature:
            ethersConfig.checkContractWalletSignature,
        }
      }
    }
    return global
  }

  // Backward compat: auto-detect ethers
  const { tryAutoDetectEthers } = await import('./ethersCompat')
  const ethersConfig = await tryAutoDetectEthers(provider)
  if (ethersConfig) {
    return ethersConfig
  }

  throw new SiweError(
    SiweErrorType.MISSING_CONFIG,
    'SiweConfig via configure(), opts.config, or auto-detection',
    'No config found',
  )
}

export class SiweMessage {
  /**RFC 3986 URI scheme for the authority that is requesting the signing. */
  scheme?: string
  /**RFC 4501 dns authority that is requesting the signing. */
  domain: string
  /**Ethereum address performing the signing conformant to capitalization
   * encoded checksum specified in EIP-55 where applicable. */
  address: string
  /**Human-readable ASCII assertion that the user will sign, and it must not
   * contain `\n`. */
  statement?: string
  /**RFC 3986 URI referring to the resource that is the subject of the signing
   *  (as in the __subject__ of a claim). */
  uri: string
  /**Current version of the message. */
  version: string
  /**EIP-155 Chain ID to which the session is bound, and the network where
   * Contract Accounts must be resolved. */
  chainId: number
  /**Randomized token used to prevent replay attacks, at least 8 alphanumeric
   * characters. */
  nonce: string
  /**ISO 8601 datetime string of the current time. */
  issuedAt?: string
  /**ISO 8601 datetime string that, if present, indicates when the signed
   * authentication message is no longer valid. */
  expirationTime?: string
  /**ISO 8601 datetime string that, if present, indicates when the signed
   * authentication message will become valid. */
  notBefore?: string
  /**System-specific identifier that may be used to uniquely refer to the
   * sign-in request. */
  requestId?: string
  /**List of information or references to information the user wishes to have
   * resolved as part of authentication by the relying party. They are
   * expressed as RFC 3986 URIs separated by `\n- `. */
  resources?: string[]
  /** Non-fatal warnings from parsing (e.g. unchecksummed address). */
  warnings: string[]

  /**
   * Creates a parsed Sign in with Ethereum Message (EIP-4361) object from a
   * string or an object. Both forms are validated against the SIWE grammar.
   * @param param {string | SiweMessage} Sign message as a string or an object.
   */
  constructor(param: string | Partial<SiweMessage>) {
    if (typeof param === 'string') {
      /* the message string (including nonce) is valid or ParsedMessage will throw */
      const parsedMessage = new ParsedMessage(param)
      this.warnings = parsedMessage.warnings
      this.scheme = parsedMessage.scheme
      this.domain = parsedMessage.domain
      this.address = parsedMessage.address
      this.statement = parsedMessage.statement
      this.uri = parsedMessage.uri
      this.version = parsedMessage.version
      this.nonce = parsedMessage.nonce
      this.issuedAt = parsedMessage.issuedAt
      this.expirationTime = parsedMessage.expirationTime
      this.notBefore = parsedMessage.notBefore
      this.requestId = parsedMessage.requestId
      this.chainId = parsedMessage.chainId
      this.resources = parsedMessage.resources
    } else {
      this.warnings = []
      this.scheme = param?.scheme ?? undefined
      this.domain = param.domain
      this.address = param.address
      this.statement = param?.statement
      this.uri = param.uri
      this.version = param.version
      this.chainId = param.chainId
      this.nonce = param.nonce
      this.issuedAt = param?.issuedAt
      this.expirationTime = param?.expirationTime
      this.notBefore = param?.notBefore
      this.requestId = param?.requestId
      this.resources = param?.resources
      if (typeof this.chainId === 'string') {
        this.chainId = parseIntegerNumber(this.chainId)
      }
      if (!this.domain) {
        throw new SiweError(
          SiweErrorType.INVALID_DOMAIN,
          'valid domain',
          String(this.domain),
        )
      }
      if (!this.address) {
        throw new SiweError(
          SiweErrorType.INVALID_ADDRESS,
          'valid EIP-55 address',
          String(this.address),
        )
      }
      /* Normalize all-lowercase / all-uppercase inputs to EIP-55 so generated
       * messages are spec-compliant. Mixed-case with a wrong checksum is left
       * alone and rejected by the roundtrip parse below. */
      if (classifyAddressCase(this.address) === 'unchecksummed') {
        this.warnings.push(
          `address is not EIP-55 checksummed - ${this.address}`,
        )
        this.address = toChecksumAddress(this.address)
      }
      if (!this.uri) {
        throw new SiweError(
          SiweErrorType.INVALID_URI,
          'valid RFC 3986 URI',
          String(this.uri),
        )
      }
      if (!this.version) {
        throw new SiweError(
          SiweErrorType.INVALID_MESSAGE_VERSION,
          '1',
          String(this.version),
        )
      }
      if (this.chainId === undefined || this.chainId === null) {
        throw new SiweError(
          SiweErrorType.UNABLE_TO_PARSE,
          'valid chain ID',
          String(this.chainId),
        )
      }
      if (!this.nonce) {
        throw new SiweError(
          SiweErrorType.INVALID_NONCE,
          'alphanumeric nonce >= 8 chars',
          String(this.nonce),
        )
      }
      if (!this.issuedAt) {
        throw new SiweError(
          SiweErrorType.UNABLE_TO_PARSE,
          'valid ISO 8601 issuedAt',
          String(this.issuedAt),
        )
      }
      /* the message object is valid or parsing its stringified value will throw */
      const roundTrip = new ParsedMessage(this.prepareMessage())
      const mismatch = fieldMismatch(this, roundTrip)
      if (mismatch) throw mismatch
      this.warnings.push(...roundTrip.warnings)
    }
  }

  /**
   * This function can be used to retrieve an EIP-4361 formatted message for
   * signature, although you can call it directly it's advised to use
   * [prepareMessage()] instead which will resolve to the correct method based
   * on the [type] attribute of this object, in case of other formats being
   * implemented.
   * @returns {string} EIP-4361 formatted message, ready for EIP-191 signing.
   */
  toMessage(): string {
    /** Validates all fields of the object */
    // this.validateMessage();
    const headerPrefix = this.scheme
      ? `${this.scheme}://${this.domain}`
      : this.domain
    const header = `${headerPrefix} wants you to sign in with your Ethereum account:`
    const uriField = `URI: ${this.uri}`
    let prefix = [header, this.address].join('\n')
    const versionField = `Version: ${this.version}`

    const chainField = `Chain ID: ${this.chainId}`

    const nonceField = `Nonce: ${this.nonce}`

    const suffixArray = [uriField, versionField, chainField, nonceField]

    if (this.issuedAt) {
      suffixArray.push(`Issued At: ${this.issuedAt}`)
    }

    if (this.expirationTime) {
      const expiryField = `Expiration Time: ${this.expirationTime}`

      suffixArray.push(expiryField)
    }

    if (this.notBefore) {
      suffixArray.push(`Not Before: ${this.notBefore}`)
    }

    if (this.requestId !== undefined) {
      suffixArray.push(`Request ID: ${this.requestId}`)
    }

    if (this.resources) {
      suffixArray.push(
        [`Resources:`, ...this.resources.map((x) => `- ${x}`)].join('\n'),
      )
    }

    const suffix = suffixArray.join('\n')
    if (this.statement !== undefined) {
      prefix = [prefix, this.statement].join('\n\n') + '\n'
    } else {
      prefix += '\n\n'
    }
    return [prefix, suffix].join('\n')
  }

  /**
   * This method parses all the fields in the object and creates a messaging for signing
   * message according with the type defined.
   * @returns {string} Returns a message ready to be signed according with the
   * type defined in the object.
   */
  prepareMessage(): string {
    let message: string
    switch (this.version) {
      case '1': {
        message = this.toMessage()
        break
      }

      default: {
        message = this.toMessage()
        break
      }
    }
    return message
  }

  /**
   * Verifies the integrity of the object by matching its signature.
   * @param params Parameters to verify the integrity of the message, signature is required.
   * @returns {Promise<SiweMessage>} This object if valid.
   */
  async verify(
    params: VerifyParams,
    opts: VerifyOpts = { suppressExceptions: false },
  ): Promise<SiweResponse> {
    const fail = (result: SiweResponse): SiweResponse => {
      if (opts.suppressExceptions) {
        return result
      }
      throw result.error
    }

    const invalidParams = checkInvalidKeys<VerifyParams>(
      params,
      VerifyParamsKeys,
    )
    if (invalidParams.length > 0) {
      return fail({
        success: false,
        data: this,
        error: new SiweError(
          SiweErrorType.INVALID_PARAMS,
          `Valid keys: ${VerifyParamsKeys.join(', ')}`,
          `Invalid keys: ${invalidParams.join(', ')}`,
        ),
      })
    }

    const invalidOpts = checkInvalidKeys<VerifyOpts>(opts, VerifyOptsKeys)
    if (invalidOpts.length > 0) {
      return fail({
        success: false,
        data: this,
        error: new SiweError(
          SiweErrorType.INVALID_PARAMS,
          `Valid keys: ${VerifyOptsKeys.join(', ')}`,
          `Invalid keys: ${invalidOpts.join(', ')}`,
        ),
      })
    }

    // Resolve verification config
    let config: SiweConfig
    try {
      config = await resolveConfig(opts)
    } catch (e) {
      return fail({
        success: false,
        data: this,
        error: wrapError(e, SiweErrorType.MISSING_CONFIG),
      })
    }

    const { signature, scheme, domain, nonce, uri, chainId, requestId, time } =
      params

    /** Domain is required for origin binding */
    if (!domain) {
      return fail({
        success: false,
        data: this,
        error: new SiweError(SiweErrorType.MISSING_DOMAIN),
      })
    }

    /** Nonce is required for replay resistance */
    if (!nonce) {
      return fail({
        success: false,
        data: this,
        error: new SiweError(SiweErrorType.MISSING_NONCE),
      })
    }

    /** Strict mode: also require uri and chainId */
    if (opts.strict) {
      if (uri === undefined) {
        return fail({
          success: false,
          data: this,
          error: new SiweError(SiweErrorType.MISSING_URI),
        })
      }
      if (chainId == null) {
        return fail({
          success: false,
          data: this,
          error: new SiweError(SiweErrorType.MISSING_CHAIN_ID),
        })
      }
    }

    // Bind all checks to the exact text that the signature adapters will see.
    // Custom serializers may update fields as they prepare the message.
    let EIP4361Message: string
    let parsed: ParsedMessage
    try {
      EIP4361Message = this.prepareMessage()
      parsed = parseForVerification(this, EIP4361Message)
      const mismatch = fieldMismatch(this, parsed)
      if (mismatch) throw mismatch
    } catch (e) {
      return fail({
        success: false,
        data: this,
        error: wrapError(e, SiweErrorType.MALFORMED_MESSAGE),
      })
    }

    /** Scheme for domain binding */
    if (scheme !== undefined && scheme !== parsed.scheme) {
      return fail({
        success: false,
        data: this,
        error: new SiweError(
          SiweErrorType.SCHEME_MISMATCH,
          scheme,
          parsed.scheme,
        ),
      })
    }

    /** Domain binding */
    if (domain !== undefined && domain !== parsed.domain) {
      return fail({
        success: false,
        data: this,
        error: new SiweError(
          SiweErrorType.DOMAIN_MISMATCH,
          domain,
          parsed.domain,
        ),
      })
    }

    /** Nonce binding */
    if (nonce !== undefined && nonce !== parsed.nonce) {
      return fail({
        success: false,
        data: this,
        error: new SiweError(SiweErrorType.NONCE_MISMATCH, nonce, parsed.nonce),
      })
    }

    /** URI binding */
    if (uri !== undefined && uri !== parsed.uri) {
      return fail({
        success: false,
        data: this,
        error: new SiweError(SiweErrorType.URI_MISMATCH, uri, parsed.uri),
      })
    }

    /** Chain binding */
    if (chainId != null && chainId !== parsed.chainId) {
      return fail({
        success: false,
        data: this,
        error: new SiweError(
          SiweErrorType.CHAIN_ID_MISMATCH,
          String(chainId),
          String(parsed.chainId),
        ),
      })
    }

    /** Request ID binding */
    if (requestId !== undefined && requestId !== parsed.requestId) {
      return fail({
        success: false,
        data: this,
        error: new SiweError(
          SiweErrorType.REQUEST_ID_MISMATCH,
          requestId,
          parsed.requestId,
        ),
      })
    }

    try {
      checkTimes(parsed, time)
    } catch (e) {
      return fail({
        success: false,
        data: this,
        error: wrapError(e, SiweErrorType.INVALID_TIME_FORMAT),
      })
    }

    // The returned data is the caller's instance. Do not mark changed fields
    // as verified if the caller changed them while a wallet check was pending.
    const finish = (result: SiweResponse): SiweResponse => {
      if (!result.success) return fail(result)
      const error = fieldMismatch(this, parsed)
      return error ? fail({ success: false, data: this, error }) : result
    }

    /** Recover address from signature */
    let addr: string | undefined
    try {
      addr = await config.verifyMessage(EIP4361Message, signature)
    } catch {
      // verifyMessage throws on malformed signatures — fall through to INVALID_SIGNATURE
    }

    /** Match signature with message's address (case-insensitive: the message
     * may carry an unchecksummed address, while recovery returns checksummed) */
    if (addr && addr.toLowerCase() === parsed.address.toLowerCase()) {
      return finish({ success: true, data: this })
    }

    const EIP1271Promise = checkContractWalletSignature(
      {
        address: parsed.address,
        chainId: parsed.chainId,
        prepareMessage: () => EIP4361Message,
      },
      signature,
      config,
    )
      .then((isValid): SiweResponse => {
        if (!isValid) {
          return {
            success: false,
            data: this,
            error: new SiweError(
              SiweErrorType.INVALID_SIGNATURE,
              addr,
              `Resolved address to be ${parsed.address}`,
            ),
          }
        }
        return { success: true, data: this }
      })
      .catch((error): SiweResponse => {
        if (error instanceof ChainIdMismatchError) {
          return {
            success: false,
            data: this,
            error: new SiweError(
              SiweErrorType.INVALID_SIGNATURE_CHAIN_ID,
              String(parsed.chainId),
              error.message,
            ),
          }
        }
        return {
          success: false,
          data: this,
          error: wrapError(error, SiweErrorType.INVALID_SIGNATURE),
        }
      })

    const [EIP1271Response, fallbackResponse] = await Promise.all([
      EIP1271Promise,
      opts
        ?.verificationFallback?.(params, opts, this, EIP1271Promise)
        ?.then((res) => res)
        ?.catch((res: SiweResponse) => res),
    ])

    return finish(fallbackResponse ?? EIP1271Response)
  }
}
