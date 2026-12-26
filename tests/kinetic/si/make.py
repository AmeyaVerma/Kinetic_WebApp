# Makes the made-up SI files of the tests: python3 make.py. Every name, number and address in them is a SAMPLE.
import subprocess, sys, os
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4
import docx, openpyxl
BOX = sys.argv[1].split(',')
SHIP = ['SAMPLE EXPORTS PRIVATE LIMITED', '12, Sample Road, Mumbai 400001', 'India']
CON = ['SAMPLE TRADING FZE', 'WAREHOUSE 9, SAMPLE FREE ZONE', 'DUBAI, UAE']
NOT = ['SAMPLE TRADING FZE', 'DUBAI, UAE']
SEAL = ['SL204511', 'SL204577', 'SL204513']
ROWS = [(n, s, '40HC', '420', '25113.333', '66.167') for n, s in zip(BOX, SEAL)]
HEAD = ['Container No', 'Seal No', 'Type', 'Packages', 'Gross Weight (KGS)', 'Measurement (CBM)']
GOODS = ['SAMPLE COTTON FABRICS', 'HS CODE: 5208.11']
def pdf(path):
    c = canvas.Canvas(path, pagesize=A4); w, h = A4
    def t(x, y, s, b=False, z=9): c.setFont('Helvetica-Bold' if b else 'Helvetica', z); c.drawString(x, h - y, s)
    t(200, 40, 'SHIPPING INSTRUCTIONS (SAMPLE)', True, 13)
    def box(x, y, bw, bh, label, lines):
        c.rect(x, h - y - bh, bw, bh); t(x + 4, y + 11, label, True, 8)
        for i, l in enumerate(lines): t(x + 4, y + 25 + i * 12, l)
    box(40, 60, 260, 75, 'SHIPPER', SHIP); box(300, 60, 255, 75, 'BOOKING NO', ['SAMPLE BOOKING 01'])
    box(40, 135, 260, 75, 'CONSIGNEE', CON); box(300, 135, 255, 75, 'BL TYPE', ['ORIGINAL'])
    box(40, 210, 260, 65, 'NOTIFY PARTY', NOT); box(300, 210, 255, 65, 'FREIGHT', ['FREIGHT PREPAID'])
    box(40, 275, 130, 40, 'VESSEL', ['LUK']); box(170, 275, 130, 40, 'VOYAGE NO', ['LUK623'])
    box(300, 275, 128, 40, 'PORT OF LOADING', ['SOHAR, OMAN']); box(428, 275, 127, 40, 'PORT OF DISCHARGE', ['JEBEL ALI, UAE'])
    xs = [44, 130, 200, 250, 320, 430]
    c.rect(40, h - 420, 515, 100)
    for x, s in zip(xs, HEAD): t(x, 335, s, True, 8)
    for i, r in enumerate(ROWS):
        for x, s in zip(xs, r): t(x, 352 + i * 15, s)
    c.rect(40, h - 540, 515, 120)
    t(44, 432, 'DESCRIPTION OF GOODS', True, 8); t(44, 446, '1,260 PACKAGES')
    for i, l in enumerate(GOODS): t(44, 460 + i * 13, l)
    t(330, 432, 'GROSS WEIGHT', True, 8); t(330, 446, '75,430.000 KGS'); t(440, 432, 'NET WEIGHT', True, 8); t(440, 446, '74,250.000 KGS')
    t(330, 470, 'MEASUREMENT', True, 8); t(330, 484, '198.500 CBM')
    c.save()
pdf('si_sample.pdf')
# a scan: the page as a slightly turned grey picture
subprocess.run(['pdftoppm', '-r', '170', '-singlefile', '-png', 'si_sample.pdf', '_p'], check=True)
subprocess.run(['convert', '_p.png', '-colorspace', 'Gray', '-background', 'white', '-rotate', '0.3', '-quality', '60', 'si_sample_scan.jpg'], check=True); os.remove('_p.png')
# Word: heading left, text right; then the containers
d = docx.Document(); d.add_heading('Shipping instructions (SAMPLE)', 1); tb = d.add_table(rows=0, cols=2)
for k, v in [('Shipper', SHIP), ('Consignee', CON), ('Notify Party', NOT), ('Vessel / Voyage', ['LUK / LUK623']), ('Port of Loading', ['SOHAR']), ('Port of Discharge', ['JEBEL ALI']), ('Freight', ['Prepaid']), ('BL Type', ['Original']),
             ('Description of Goods', ['1,260 PACKAGES'] + GOODS), ('Gross Weight', ['75,430.000 KGS']), ('Net Weight', ['74,250.000 KGS']), ('Measurement', ['198.500 CBM'])]:
    r = tb.add_row().cells; r[0].text = k; r[1].text = '\n'.join(v)
d.add_paragraph('')
t2 = d.add_table(rows=1, cols=6)
for c, s in zip(t2.rows[0].cells, HEAD): c.text = s
for row in ROWS:
    for c, s in zip(t2.add_row().cells, row): c.text = s
d.save('si_sample.docx')
# Excel: the address over several rows under the name
wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'SI'; ws.append(['SHIPPING INSTRUCTIONS (SAMPLE)'])
def kv(k, v):
    for i, l in enumerate(v): ws.append([k if i == 0 else None, l])
for k, v in [('Shipper:', SHIP), ('Consignee:', CON), ('Notify Party:', NOT), ('Vessel / Voyage:', ['LUK / LUK623']), ('Port of Loading:', ['SOHAR']), ('Port of Discharge:', ['JEBEL ALI']), ('Freight:', ['PREPAID']), ('BL Type:', ['ORIGINAL']),
             ('Description of Goods:', ['1,260 PACKAGES'] + GOODS), ('Gross Weight:', ['75,430.000 KGS']), ('Net Weight:', ['74,250.000 KGS']), ('Measurement:', ['198.500 CBM'])]: kv(k, v)
ws.append([]); ws.append(HEAD)
for r in ROWS: ws.append([r[0], r[1], r[2], int(r[3]), float(r[4]), float(r[5])])
wb.save('si_sample.xlsx')
# not what the name says
open('si_sample_wrong.pdf', 'wb').write(b'<html><script>alert(1)</script></html>')
