"""Read Eastmoney day64 public bars from stdin. No client or account access."""

import base64
import io
import json
import lzma
import struct
import sys

# Market/board identifiers found in the desktop terminal's daily archives.
HEADERS = {'sh': {0x10102, 0x10103}, 'sz': {0x50, 13, 6, 8, 7}, 'bk': {0x2d5a63}}


def decode(data, market, day, opens=None):
    if data[:6] != bytes.fromhex('015d00400000'):
        raise ValueError('unsupported day64 header')
    decoder = lzma.LZMADecompressor(format=lzma.FORMAT_RAW, filters=[
        dict(id=lzma.FILTER_LZMA1, dict_size=16384, lc=3, lp=0, pb=2)])
    payload = decoder.decompress(data[6:], max_length=2**20)
    if not decoder.eof or decoder.unused_data:
        raise ValueError('incomplete day64 file')
    date, count = struct.unpack_from('<II', payload)
    if date != day or not 100 <= count <= 10000:
        raise ValueError((date, count))
    stream = io.StringIO(''.join(f'{x:08b}' for x in payload[8:]))

    def read(n):
        bits = stream.read(n)
        if len(bits) != n:
            raise ValueError('short record')
        return int(bits, 2)

    def prefix(limit):
        for i in range(limit):
            if not read(1):
                return i
        return limit

    def wide():
        value = read(32)
        # Larger values use a base-16 exponent.
        return (value & 0x1fffffff) << (4 * (value >> 29))

    # Small price movements are relative to the open or low.
    # A four-bit escape switches to an absolute 32-bit price.
    def price(base, sign=1):
        kind = prefix(4)
        if kind == 4:
            return read(32)
        return base + sign * (read((4, 6, 8, 16)[kind]) + (0, 16, 80, 336)[kind])

    result = {}
    for idx in range(count):
        if read(2):
            raise ValueError(('bad code', idx, stream.tell()))
        code = f'{read(24):06x}'
        if (not code.isdigit() or read(22) not in HEADERS[market]
                or read(20) != 0x78000):
            raise ValueError(('bad header', idx, code, stream.tell()))
        if market == 'bk':
            if not code.endswith('00'):
                raise ValueError('invalid board code')
            code = 'BK' + code[:4]
        if code in result or read(1):
            raise ValueError(('bad record', idx, code))
        kind = prefix(3)
        op = read((kind + 1)*8) + (0, 256, 65792, 0)[kind]
        kind = prefix(3)
        vol = wide() if kind == 3 else read((24, 16, 12)[kind]) + (69632, 4096, 0)[kind]
        hi = price(op)
        lo = price(op, -1)
        close = price(lo)
        scale = 1000 if market == 'bk' or code.startswith(('9', '2')) else 100
        kind = read(2)
        if kind == 3:
            amount = wide()
        else:
            width = (16, 24, 28)[kind]
            delta = read(width)
            if delta >= (1 << (width-1)):
                delta -= 1 << width
            delta += (1 if delta >= 0 else -1) * (0, 32768, 8421376)[kind]
            # Only two-decimal quotes store cash relative to the midpoint.
            mid = (hi+lo)*vol//200 if scale == 100 else 0
            step = 1
            while mid >= 1 << 28:
                mid = (mid + 8) >> 4
                step *= 16
            amount = mid * step + delta
        if market == 'bk':
            vol //= 100
        if code.startswith('2') or (code.startswith('9') and not code.startswith('92')):  # B shares
            continue
        if not (0 < lo <= min(op, close) <= max(op, close) <= hi and vol > 0 and amount > 0):
            raise ValueError(('invalid bar', code))
        # V43 stores prices as single-precision floats.
        prices = struct.unpack('<fff', struct.pack('<fff', close/scale, hi/scale, lo/scale))
        result[code] = [*(round(p, 2) for p in prices), vol, amount]
        if opens is not None:
            opens[code] = round(struct.unpack('<f', struct.pack('<f', op/scale))[0], 2)
    tail = stream.read()
    if len(tail) > 31 or '1' in tail:
        raise ValueError(('tail', len(tail)))
    return result


if __name__ == '__main__':
    request = json.load(sys.stdin)
    bars = {}
    opens = {} if request.get('includeOpen') else None
    for market in ('bk', 'sh', 'sz'):
        try:
            group = decode(base64.b64decode(request[market], validate=True), market, request['day'], opens)
        except (ValueError, lzma.LZMAError, struct.error) as error:
            sys.exit(f'{market} day64: {error}')
        if bars.keys() & group.keys():
            sys.exit('duplicate codes')
        bars.update(group)
    json.dump(bars if opens is None else {'bars': bars, 'opens': opens}, sys.stdout, separators=(',', ':'))
