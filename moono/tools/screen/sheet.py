"""Contact sheet of the preview pictures: python3 tools/screen/sheet.py build/screens [prefix]"""
import zlib, struct, sys, os
def readpng(p):
    b = open(p, 'rb').read(); pos = 8; idat = b''
    while pos < len(b):
        ln = struct.unpack('>I', b[pos:pos+4])[0]; t = b[pos+4:pos+8]; d = b[pos+8:pos+8+ln]
        if t == b'IHDR': w, h = struct.unpack('>II', d[:8])
        if t == b'IDAT': idat += d
        pos += 12 + ln
    raw = zlib.decompress(idat); st = w * 3
    return w, h, [raw[y*(st+1)+1:(y+1)*(st+1)] for y in range(h)]
d = sys.argv[1]
pre = sys.argv[2] if len(sys.argv) > 2 else ''
names = sorted(f[:-4] for f in os.listdir(d) if f.endswith('.png') and f.startswith(pre) and not f.startswith('sheet'))
imgs = [readpng(os.path.join(d, n + '.png')) for n in names if os.path.exists(os.path.join(d, n + '.png'))]
W, H = imgs[0][0], imgs[0][1]; cols = 3; pad = 12; rows = (len(imgs) + cols - 1) // cols
SW = cols*W + (cols+1)*pad; SH = rows*H + (rows+1)*pad
sheet = [bytearray(b'\x50\x50\x58' * SW) for _ in range(SH)]
for k, (w, h, rws) in enumerate(imgs):
    ox = pad + (k % cols)*(W + pad); oy = pad + (k // cols)*(H + pad)
    for y in range(h): sheet[oy+y][ox*3:(ox+w)*3] = rws[y]
raw = b''.join(b'\x00' + bytes(r) for r in sheet)
def ch(t, dd): return struct.pack('>I', len(dd)) + t + dd + struct.pack('>I', zlib.crc32(t + dd) & 0xffffffff)
open(os.path.join(d, 'sheet' + (('_' + pre) if pre else '') + '.png'), 'wb').write(b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', SW, SH, 8, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(raw)) + ch(b'IEND', b''))
