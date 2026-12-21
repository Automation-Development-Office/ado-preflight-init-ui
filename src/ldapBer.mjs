/**
 * Minimal BER codec for LDAPv3 simple bind, search, and unbind.
 *
 * Only the tags this client sends or reads are implemented. The decoder never
 * throws on truncated input; callers treat a short buffer as "need more data".
 */

const TAG = Object.freeze({
  BOOLEAN: 0x01,
  INTEGER: 0x02,
  OCTET_STRING: 0x04,
  NULL: 0x05,
  ENUMERATED: 0x0a,
  SEQUENCE: 0x30,
  SET: 0x31,
  BIND_REQUEST: 0x60,
  BIND_RESPONSE: 0x61,
  UNBIND_REQUEST: 0x42,
  SEARCH_REQUEST: 0x63,
  SEARCH_RESULT_ENTRY: 0x64,
  SEARCH_RESULT_DONE: 0x65,
  SEARCH_RESULT_REF: 0x73,
  EXTENDED_REQUEST: 0x77,
  EXTENDED_RESPONSE: 0x78
});

export const LDAP_STARTTLS_OID = '1.3.6.1.4.1.1466.20037';

export { TAG };

export function encodeLength(length) {
  if (length < 128) return Buffer.from([length]);
  const bytes = [];
  let remaining = length;
  while (remaining > 0) {
    bytes.unshift(remaining & 0xff);
    remaining >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

export function encodeTlv(tag, value) {
  const body = Buffer.isBuffer(value) ? value : Buffer.from(value || []);
  return Buffer.concat([Buffer.from([tag]), encodeLength(body.length), body]);
}

export function encodeInteger(value) {
  let n = Number(value) || 0;
  if (n === 0) return encodeTlv(TAG.INTEGER, Buffer.from([0]));
  const bytes = [];
  let remaining = n;
  while (remaining > 0) {
    bytes.unshift(remaining & 0xff);
    remaining >>= 8;
  }
  if (bytes[0] & 0x80) bytes.unshift(0);
  return encodeTlv(TAG.INTEGER, Buffer.from(bytes));
}

export function encodeEnumerated(value) {
  return encodeTlv(TAG.ENUMERATED, Buffer.from([Number(value) & 0xff]));
}

export function encodeBoolean(value) {
  return encodeTlv(TAG.BOOLEAN, Buffer.from([value ? 0xff : 0x00]));
}

export function encodeOctetString(value) {
  return encodeTlv(TAG.OCTET_STRING, Buffer.from(String(value ?? ''), 'utf8'));
}

export function encodeSequence(parts) {
  return encodeTlv(TAG.SEQUENCE, Buffer.concat(parts));
}

export function decodeLength(buffer, offset = 0) {
  if (offset >= buffer.length) return null;
  const first = buffer[offset];
  if (first < 128) return { length: first, size: 1 };
  const count = first & 0x7f;
  if (count === 0 || count > 4 || offset + 1 + count > buffer.length) return null;
  let length = 0;
  for (let i = 0; i < count; i += 1) length = (length << 8) | buffer[offset + 1 + i];
  return { length, size: 1 + count };
}

export function readTlv(buffer, offset = 0) {
  if (offset >= buffer.length) return null;
  const tag = buffer[offset];
  const len = decodeLength(buffer, offset + 1);
  if (!len) return null;
  const start = offset + 1 + len.size;
  const end = start + len.length;
  if (end > buffer.length) return null;
  return { tag, value: buffer.subarray(start, end), next: end };
}

export function readInteger(tlv) {
  if (!tlv || !tlv.value.length) return 0;
  let n = 0;
  for (const byte of tlv.value) n = (n << 8) | byte;
  return n;
}

export function readString(tlv) {
  return tlv ? Buffer.from(tlv.value).toString('utf8') : '';
}

export function encodeLdapMessage(messageId, protocolOp) {
  return encodeSequence([encodeInteger(messageId), protocolOp]);
}

export function encodeBindRequest(messageId, bindDn, password) {
  const body = Buffer.concat([
    encodeInteger(3),
    encodeOctetString(bindDn),
    encodeTlv(0x80, Buffer.from(String(password ?? ''), 'utf8'))
  ]);
  return encodeLdapMessage(messageId, encodeTlv(TAG.BIND_REQUEST, body));
}

export function encodeUnbindRequest(messageId) {
  return encodeLdapMessage(messageId, encodeTlv(TAG.UNBIND_REQUEST, Buffer.alloc(0)));
}

export function encodeStartTlsRequest(messageId) {
  return encodeLdapMessage(
    messageId,
    encodeTlv(TAG.EXTENDED_REQUEST, encodeTlv(0x80, Buffer.from(LDAP_STARTTLS_OID, 'utf8')))
  );
}

function encodeFilter(filter) {
  if (!filter || filter.present) {
    return encodeTlv(0x87, Buffer.from(String(filter?.present || 'objectClass'), 'utf8'));
  }
  if (filter.equal) {
    return encodeTlv(0xa3, Buffer.concat([
      encodeOctetString(filter.equal.attribute),
      encodeOctetString(filter.equal.value)
    ]));
  }
  if (Array.isArray(filter.or)) {
    return encodeTlv(0xa1, Buffer.concat(filter.or.map(encodeFilter)));
  }
  if (Array.isArray(filter.and)) {
    return encodeTlv(0xa0, Buffer.concat(filter.and.map(encodeFilter)));
  }
  return encodeTlv(0x87, Buffer.from('objectClass', 'utf8'));
}

export function encodeSearchRequest(messageId, {
  baseDn = '',
  scope = 2,
  sizeLimit = 20,
  timeLimit = 8,
  filter = { present: 'objectClass' },
  attributes = []
} = {}) {
  const body = Buffer.concat([
    encodeOctetString(baseDn),
    encodeEnumerated(scope),
    encodeEnumerated(0),
    encodeInteger(sizeLimit),
    encodeInteger(timeLimit),
    encodeBoolean(false),
    encodeFilter(filter),
    encodeSequence(attributes.map((name) => encodeOctetString(name)))
  ]);
  return encodeLdapMessage(messageId, encodeTlv(TAG.SEARCH_REQUEST, body));
}

function parseResult(tlv) {
  let offset = 0;
  const code = readTlv(tlv.value, offset);
  offset = code ? code.next : offset;
  const matched = readTlv(tlv.value, offset);
  offset = matched ? matched.next : offset;
  const diagnostic = readTlv(tlv.value, offset);
  return {
    resultCode: readInteger(code),
    diagnostic: readString(diagnostic)
  };
}

function parseSearchEntry(tlv) {
  let offset = 0;
  const dn = readTlv(tlv.value, offset);
  offset = dn ? dn.next : offset;
  const attrsTlv = readTlv(tlv.value, offset);
  const attributes = {};
  if (attrsTlv) {
    let attrOffset = 0;
    while (attrOffset < attrsTlv.value.length) {
      const attr = readTlv(attrsTlv.value, attrOffset);
      if (!attr) break;
      attrOffset = attr.next;
      const nameTlv = readTlv(attr.value, 0);
      const valuesTlv = nameTlv ? readTlv(attr.value, nameTlv.next) : null;
      const name = readString(nameTlv);
      const values = [];
      if (valuesTlv) {
        let valueOffset = 0;
        while (valueOffset < valuesTlv.value.length) {
          const item = readTlv(valuesTlv.value, valueOffset);
          if (!item) break;
          values.push(readString(item));
          valueOffset = item.next;
        }
      }
      if (name) attributes[name] = values;
    }
  }
  return { dn: readString(dn), attributes };
}

function encodeResult(tag, resultCode = 0, diagnostic = '') {
  return encodeTlv(tag, Buffer.concat([
    encodeEnumerated(resultCode),
    encodeOctetString(''),
    encodeOctetString(diagnostic)
  ]));
}

export function encodeBindResponse(messageId, resultCode = 0, diagnostic = '') {
  return encodeLdapMessage(messageId, encodeResult(TAG.BIND_RESPONSE, resultCode, diagnostic));
}

export function encodeSearchResultEntry(messageId, dn, attributes = {}) {
  const attrParts = Object.entries(attributes).map(([name, values]) => encodeSequence([
    encodeOctetString(name),
    encodeTlv(TAG.SET, (Array.isArray(values) ? values : [values]).map((value) => encodeOctetString(value)))
  ]));
  return encodeLdapMessage(messageId, encodeTlv(TAG.SEARCH_RESULT_ENTRY, Buffer.concat([
    encodeOctetString(dn),
    encodeSequence(attrParts)
  ])));
}

export function encodeSearchResultDone(messageId, resultCode = 0, diagnostic = '') {
  return encodeLdapMessage(messageId, encodeResult(TAG.SEARCH_RESULT_DONE, resultCode, diagnostic));
}

export function decodeLdapMessage(buffer) {
  const outer = readTlv(buffer, 0);
  if (!outer || outer.tag !== TAG.SEQUENCE) return null;
  const idTlv = readTlv(outer.value, 0);
  if (!idTlv) return null;
  const op = readTlv(outer.value, idTlv.next);
  if (!op) return null;
  const message = {
    messageId: readInteger(idTlv),
    tag: op.tag,
    bytes: outer.next,
    resultCode: 0,
    diagnostic: '',
    entry: null
  };
  if (op.tag === TAG.BIND_RESPONSE || op.tag === TAG.SEARCH_RESULT_DONE || op.tag === TAG.EXTENDED_RESPONSE) {
    Object.assign(message, parseResult(op));
  } else if (op.tag === TAG.SEARCH_RESULT_ENTRY) {
    message.entry = parseSearchEntry(op);
  }
  return message;
}

export function takeLdapMessages(buffer) {
  const messages = [];
  let offset = 0;
  while (offset < buffer.length) {
    const decoded = decodeLdapMessage(buffer.subarray(offset));
    if (!decoded) break;
    messages.push(decoded);
    offset += decoded.bytes;
  }
  return { messages, rest: buffer.subarray(offset) };
}
