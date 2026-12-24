"""Draws the sample floor plans in public/samples as clean SVG. Run: python3 scripts/make-samples.py
Lengths are in metres. Floors of one building share an origin, so stairs line up between storeys."""
import json, math, os
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'samples')
S, INK = 40, '#1b1b1b'

class Plan:
    def __init__(self, name, title, w, h, k=1, ox=0, oy=0, scale=S):
        self.name, self.title, self.w, self.h, self.k, self.ox, self.oy, self.s, self.walls, self.over = name, title, w, h, k, ox, oy, scale, [], []
    def X(self, x): return round(((x - self.ox) * self.k + 3) * self.s, 1)
    def Y(self, y): return round(((y - self.oy) * self.k + 3) * self.s, 1)
    def line(self, a, x0, y0, x1, y1, w, c=INK, cap='butt'): a.append(f'<line x1="{self.X(x0)}" y1="{self.Y(y0)}" x2="{self.X(x1)}" y2="{self.Y(y1)}" stroke="{c}" stroke-width="{round(w * self.s, 1)}" stroke-linecap="{cap}"/>')
    def wall(self, *pts, t=.16):
        for (a, b), (c, d) in zip(pts, pts[1:]): self.line(self.walls, a, b, c, d, t, cap='square')
    def outer(self, *pts, t=.24): self.wall(*pts, pts[0], t=t)
    def room(self, x0, y0, x1, y1, name=None, at=None):
        self.wall((x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0))
        if name: self.text(name, *(at or ((x0 + x1) / 2, (y0 + y1) / 2)))
    def solid(self, x0, y0, x1, y1, name='LIFTS'):
        """Lift shafts, drawn the usual way: a closed box with a cross"""
        self.wall((x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0))
        for a, b in ((y0, y1), (y1, y0)): self.line(self.over, x0, a, x1, b, .03, '#999')
        self.text(name, (x0 + x1) / 2, (y0 + y1) / 2)
    def text(self, t, x, y, size=.42, c='#333'): self.over.append(f'<text x="{self.X(x)}" y="{self.Y(y)}" font-family="Helvetica,Arial" font-size="{round(size * self.s, 1)}" text-anchor="middle" fill="{c}">{t}</text>')
    def gap(self, x, y, w, ang=0, t=.34):
        dx, dy = math.cos(math.radians(ang)) * w / 2 / self.k, math.sin(math.radians(ang)) * w / 2 / self.k
        self.line(self.over, x - dx, y - dy, x + dx, y + dy, t, '#fff'); return dx, dy
    def door(self, x, y, w=.9, ang=0, side=1):
        """A door centred at x, y in a wall that runs at ang degrees; side says which way it opens"""
        dx, dy = self.gap(x, y, w, ang); hx, hy = x - dx, y - dy; nx, ny = -dy * 2 * side, dx * 2 * side
        self.line(self.over, hx, hy, hx + nx, hy + ny, .05, '#333'); r = round(w * self.s, 1)
        self.over.append(f'<path d="M{self.X(hx + nx)} {self.Y(hy + ny)} A{r} {r} 0 0 {0 if side > 0 else 1} {self.X(x + dx)} {self.Y(y + dy)}" fill="none" stroke="#777" stroke-width="1"/>')
    def window(self, x, y, w=1.8, ang=0):
        dx, dy = self.gap(x, y, w, ang)
        for o in (-.1, 0, .1):
            nx, ny = (-dy, dx); n = math.hypot(nx, ny) * self.k; self.line(self.over, x - dx + nx / n * o, y - dy + ny / n * o, x + dx + nx / n * o, y + dy + ny / n * o, .04, '#333')
    def stair(self, x, y, w=1.2, n=12, ink=.038):
        """Two flights side by side, starting at x, y. Treads are 0.28 m."""
        q = 1 / self.k
        for f in (0, w + .2):
            for i in range(n):
                self.line(self.over, x + f * q, y + i * .28 * q, x + (f + w) * q, y + i * .28 * q, ink, '#333' if ink < .05 else '#000')
    def save(self):
        s, W, H = self.s, self.w + 6, self.h + 7; o = []
        def l(a, b, c, d): o.append(f'<line x1="{a*s}" y1="{b*s}" x2="{c*s}" y2="{d*s}" stroke="#333" stroke-width="1"/>')
        l(3, 1.6, 3 + self.w, 1.6); l(3, 1.3, 3, 1.9); l(3 + self.w, 1.3, 3 + self.w, 1.9); l(1.6, 3, 1.6, 3 + self.h); l(1.3, 3, 1.9, 3); l(1.3, 3 + self.h, 1.9, 3 + self.h)
        f = max(.45, self.w * .013) * s
        o.append(f'<text x="{(3+self.w/2)*s}" y="{1.4*s}" font-family="Helvetica,Arial" font-size="{f:.0f}" text-anchor="middle" fill="#333">{self.w:.1f} m</text>')
        o.append(f'<text transform="translate({1.4*s},{(3+self.h/2)*s}) rotate(-90)" font-family="Helvetica,Arial" font-size="{f:.0f}" text-anchor="middle" fill="#333">{self.h:.1f} m</text>')
        o.append(f'<text x="{(3+self.w/2)*s}" y="{(self.h+6)*s}" font-family="Helvetica,Arial" font-size="{f:.0f}" text-anchor="middle" fill="#333">{self.title}</text>')
        svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="{W*s:.0f}" height="{H*s:.0f}" viewBox="0 0 {W*s:.0f} {H*s:.0f}"><rect width="100%" height="100%" fill="#fff"/>' + ''.join(self.walls + self.over + o) + '</svg>'
        open(os.path.join(OUT, self.name + '.svg'), 'w').write(svg)

# ---------- Office: Faisal One, Shahrah-e-Faisal, Karachi. Traced from the sales brochure; x and y are pixels of that picture. ----------
def office_typical():
    p = Plan('office-typical-floor', 'OFFICE TOWER: TYPICAL UPPER FLOOR PLAN, 11 TO 21', 41.9, 76.2, .0389, 58, 25, 30)
    p.outer((58,25),(1135,25),(1135,835),(855,835),(855,1283),(918,1283),(918,1985),(368,1985),(368,1958),(58,1958))
    w = p.wall
    w((58,372),(1135,372)); w((58,421),(605,421),(605,615),(58,615)); w((668,1402),(668,421),(1135,421))
    for x in (338,590,842): w((x,25),(x,372))
    w((668,612),(1135,612)); w((668,835),(855,835)); w((668,1283),(855,1283)); w((605,615),(605,705))
    w((180,615),(180,1255),(58,1255))
    for y in (735,862,992,1120): w((58,y),(180,y))
    w((232,705),(320,705),(320,890),(232,890),(232,705)); w((232,1000),(320,1000),(320,1140),(232,1140),(232,1000))
    w((320,890),(320,1000)); w((320,1140),(320,1255)); w((180,1255),(320,1255)); w((232,1255),(232,1450),(320,1450),(320,1255))
    w((320,1350),(368,1350),(368,1958)); w((320,1402),(368,1402)); w((58,1648),(368,1648)); w((668,1402),(415,1402),(415,1985)); w((415,1545),(918,1545)); w((415,1750),(918,1750))
    p.solid(320,705,605,890); p.solid(320,990,605,1160); p.solid(320,1255,605,1350)
    p.stair(236,745,1.4); p.stair(236,1300,1.4); p.text('STAIR',276,858); p.text('STAIR',276,1412)
    for x in (235,440,735,940): p.door(x,372,1,0,-1)
    for x,y in ((605,480),(668,490),(668,790),(668,1195),(415,1690),(415,1800),(368,1700),(368,1600)): p.door(x,y,1,90,1 if x in (605,368) else -1)
    p.door(540,1402,1); p.door(605,660,1,90)
    for y in (675,800,930,1050,1190): p.door(180,y,.9,90)
    p.door(232,722,1,90,-1); p.door(276,1255,1,0,1); p.door(320,945,1,90); p.door(320,1207,1,90); p.door(232,1070,.9,90,-1)
    for i,(x,y) in enumerate(((198,200),(464,200),(716,200),(988,200),(330,520),(900,520),(900,725),(760,1060),(740,1460),(660,1650),(660,1870),(210,1800),(150,1500)),1): p.text(f'OFFICE {i}', x, y, .7)
    p.text('CORRIDOR',480,402,.55); p.text('LIFT LOBBY',470,948,.6); p.text('LIFT LOBBY',470,1215,.6); p.text('TOILET',119,680,.5); p.text('ELECTRICAL',119,805,.38); p.text('MECHANICAL',119,935,.38); p.text('MECHANICAL',119,1062,.38); p.text('ELECTRICAL',119,1195,.38); p.text('SERVICE LOBBY',400,665,.5); p.text('STORE',276,1105,.45)
    for x in (198,464,716,988): p.window(x,25)
    for y in (200,520,725): p.window(1135,y,1.8,90)
    for y in (1640,1860): p.window(918,y,1.8,90)
    p.window(855,1060,1.8,90); p.window(58,1800,1.8,90); p.window(58,1450,1.8,90); p.window(58,520,1.8,90)
    p.save()

def office_ground():
    p = Plan('office-ground-floor', 'OFFICE TOWER: GROUND FLOOR PLAN', 45.3, 55.2, .0516, 357, 275, 30)
    p.outer((357,735),(718,735),(718,275),(1037,275),(1120,385),(1190,480),(1225,600),(1235,712),(1220,873),(1005,873),(1005,1030),(890,1265),(433,1265),(433,1345),(357,1345))
    w = p.wall
    w((778,437),(778,775)); w((718,350),(845,350)); w((752,350),(752,437),(845,437)); w((845,275),(845,437)); w((778,565),(1215,565)); w((778,712),(1235,712))
    w((357,775),(893,775),(893,873)); w((688,775),(688,873),(1005,873))
    w((357,918),(433,918),(433,775)); w((357,997),(433,997),(433,1110),(357,1110)); w((357,1190),(433,1190),(433,1265))
    p.solid(433,775,645,918); p.solid(433,997,645,1110); p.solid(433,1190,645,1265)
    p.stair(363,800,1.4); p.stair(363,1225,1.4); p.text('STAIR',395,895); p.text('STAIR',395,1320)
    p.door(395,918,1); p.door(357,790,1.2,90); p.door(395,1190,1,0,-1); p.door(395,1345,1.2)
    p.door(357,957,1.8,90); p.door(395,1110,.9)
    p.door(500,735,1.5,0,-1); p.door(665,775,1)
    p.door(752,395,1,90); p.door(735,350,.9); p.door(780,275,1.2,0,-1)
    p.door(778,500,1,90,-1); p.door(778,640,1,90,-1); p.door(778,745,1,90,-1)
    p.door(1207,540,1.8,math.degrees(math.atan2(120,35)),-1); p.door(1230,656,1.8,math.degrees(math.atan2(112,10)),-1); p.door(1228,792,1.8,math.degrees(math.atan2(161,-15)),-1)
    p.door(760,873,1.5); p.door(1005,950,1.8,90,-1); p.door(760,1265,1.8)
    for t,x,y in (('SHOP 1',782,320),('SHOP 2',798,400),('SHOWROOM 1',960,460),('SHOWROOM 2',1000,645),('SHOWROOM 3',1060,800),('COFFEE SHOP',800,830),('LOBBY',800,1050)): p.text(t,x,y,.6 if x != 798 else .5)
    p.text('LIFT LOBBY',540,962,.5); p.text('LIFT LOBBY',540,1155,.5); p.text('SERVICE LOBBY',480,760,.45); p.text('TOILET',395,1055,.42)
    p.save()

# ---------- Apartments: flats sized from the Coral Towers sheets (Crescent Bay, Karachi); the arrangement around the stairs is ours. ----------
def core(p, ground=False):
    p.solid(15.2,0,18,3); p.wall((12,0),(12,17)); p.wall((18,0),(18,17)); p.wall((12,5),(15,5),(15,0)); p.wall((15,17),(15,12),(18,12))
    p.stair(12.15,.5,1.25); p.stair(15.15,13.2,1.25); p.text('STAIR',13.5,4.4,.34); p.text('STAIR',16.5,12.9,.34); p.door(13.5,5,1); p.door(16.5,12,1,0,-1); p.text('LOBBY',15,8.6)
def flats(name, title):
    p = Plan(name, title, 30, 17); p.outer((0,0),(30,0),(30,17),(0,17)); core(p)
    p.wall((0,8.5),(12,8.5)); p.wall((18,8.5),(30,8.5)); p.wall((12,12),(15,12)); p.door(13.5,12,.9); p.text('STORE',13.5,14.5)
    for i,(mx,my) in enumerate(((0,0),(1,0),(0,1),(1,1))):
        X = lambda x: 30 - x if mx else x
        Y = lambda y: 17 - y if my else y
        w = lambda *q: p.wall(*[(X(a), Y(b)) for a, b in q])
        d = lambda x, y, ang, s=1, W=.9: p.door(X(x), Y(y), W, ang, s)
        w((4.6,0),(4.6,8.5)); w((0,4.2),(4.6,4.2)); w((7,0),(7,8.5)); w((4.6,2.6),(7,2.6)); w((4.6,5.4),(7,5.4)); w((7,3.2),(12,3.2)); w((9,0),(9,3.2))
        d(12,7.3,90,1,1); d(10.5,3.2,0); d(8,3.2,0,1,.8); d(7,4,90,1,1); d(4.6,3.4,90); d(4.6,4.8,90); d(4.6,1.3,90,-1,.8); d(4.6,7,90,-1,.8)
        for t,x,y in (('BEDROOM 1',2.3,2.1),('BEDROOM 2',2.3,6.4),('BATH',5.8,1.4),('BATH',5.8,7),('PASSAGE',5.8,4.1),('LIVING',9.6,5.9),('KITCHEN',10.5,1.7),('TOILET',8,1.7)): p.text(t, X(x), Y(y), .36)
        p.window(X(2.3),Y(0)); p.window(X(0),Y(6.4),1.8,90); p.window(X(10.5),Y(0),1.2)
    p.save()
def flats_ground():
    p = Plan('apartments-ground-floor', 'APARTMENT BUILDING: GROUND FLOOR PLAN', 30, 17); p.outer((0,0),(30,0),(30,17),(0,17)); core(p)
    p.wall((0,8.5),(12,8.5)); p.wall((18,8.5),(30,8.5)); p.door(13.5,17,1.8); p.door(13.5,0,1.2); p.door(16.5,17,1.2)
    for i,x in enumerate((0,4,8,18,22,26)):
        if x not in (0,18): p.wall((x,8.5),(x,17))
        p.text(f'SHOP {i+1}', x+2, 12.6); p.door(x+2,17,1.8)
    for x,e in ((6,0),(24,30)): p.text('GARAGE',x,4.4); p.gap(x,0,5); p.door(12 if e == 0 else 18,7,1,90,1 if e == 0 else -1); p.door(e,6,1.2,90,-1 if e == 0 else 1)
    p.save()

# ---------- School: ground plus one. Room count and size follow The Citizens Foundation's published standard; the layout is ours. ----------
def school(name, title, rooms, ground):
    p = Plan(name, title, 35, 9.9); p.outer((0,0),(35,0),(35,9.9),(0,9.9)); p.wall((0,7),(35,7))
    for x in (3,10.2,17.4,24.6,28.6,32): p.wall((x,0),(x,7))
    for x in (.2,32.2): p.stair(x,1.2,1.2); p.text('STAIR',x+1.3,5.3)
    p.door(1.5,7,1.2,0,-1); p.door(33.5,7,1.2,0,-1)
    for t,x,d in zip(rooms,(6.6,13.8,21,26.6,30.3),((4,9.2),(11.2,16.4),(18.4,23.6),(26.6,),(30.3,))):
        p.text(t,x,3.6)
        for q in d: p.door(q,7,1,0,-1)
        if x < 25: p.window(x-1.7,0); p.window(x+1.7,0)
        else: p.window(x,0,1.4)
    p.text('CORRIDOR',14,8.7)
    if ground: p.door(17.5,9.9,1.8); p.door(0,8.5,1.5,90,1); p.door(35,8.5,1.5,90,-1)
    else:
        for x in (6.6,13.8,21,28): p.window(x,9.9,1.8)
    p.save()

# ---------- Factory: ground plus three. Floor uses follow a Karachi garment factory in the International Accord's public list; the layout is ours. ----------
def factory(name, title, kind):
    p = Plan(name, title, 48, 26); p.outer((0,0),(48,0),(48,26),(0,26))
    p.wall((0,6),(3.6,6),(3.6,0)); p.wall((44.4,26),(44.4,20),(48,20)); p.stair(.25,1.2,1.5); p.stair(44.65,21.4,1.5); p.text('STAIR',1.8,5.3); p.text('STAIR',46.2,25.5)
    if kind == 'ground':
        p.wall((0,10),(48,10)); p.wall((0,12.6),(48,12.6)); p.wall((22,0),(22,10)); p.wall((28,12.6),(28,26)); p.wall((36,12.6),(36,26)); p.wall((44.4,20),(44.4,12.6))
        p.door(1.8,6,1.5); p.door(1.8,0,1.5); p.door(1.8,10,1.5); p.door(46.2,20,1.5,0,-1); p.door(48,24,1.5,90,1); p.door(46.2,12.6,1.5)
        p.door(12,10,1.8,0,-1); p.door(30,10,1.8,0,-1); p.door(42,10,1.8,0,-1); p.door(8,12.6,1.8); p.door(22,12.6,1.8); p.door(32,12.6,1); p.door(40,12.6,1)
        p.door(0,11.3,1.8,90,-1); p.door(48,11.3,1.8,90,1); p.gap(36,0,1.8); p.door(14,26,1.8)
        for t,x,y in (('FABRIC STORE',12,4.5),('WAREHOUSE',36,5),('CUTTING HALL',14,19.5),('SAMPLE ROOM',32,19.5),('OFFICE',40.2,17),('CORRIDOR',24,11.5)): p.text(t,x,y,.6)
    elif kind == 'stitching':
        p.wall((32,0),(32,26)); p.wall((32,10),(48,10)); p.wall((32,20),(44.4,20)); p.wall((0,20),(4,20),(4,26))
        p.door(1.8,6,1.5); p.door(46.2,20,1.5,0,-1); p.door(32,5,1.8,90); p.door(32,13,1.8,90); p.door(32,18,1.8,90); p.door(40,10,1.8); p.door(38,20,1); p.door(4,23,1,90,-1)
        for t,x,y in (('STITCHING HALL',18,13),('CHECKING',40,5),('PACKING',40,15),('OFFICE',38,23.4),('TOILET',2,23.4)): p.text(t,x,y,.6)
        for x in range(7,30,4):
            for y in (4,8,17,21): p.over.append(f'<rect x="{p.X(x-1.2)}" y="{p.Y(y-.3)}" width="{2.4*S}" height="{.6*S}" fill="none" stroke="#999" stroke-width="1"/>')
    else:
        p.wall((26,0),(26,26)); p.wall((26,10),(48,10)); p.wall((34,0),(34,10)); p.wall((26,20),(44.4,20)); p.wall((0,20),(4,20),(4,26))
        p.door(1.8,6,1.5); p.door(46.2,20,1.5,0,-1); p.door(26,5,1,90); p.door(26,15,1.8,90); p.door(30,10,1); p.door(41,10,1.8); p.door(35,20,1); p.door(4,23,1,90,-1)
        for t,x,y in (('CANTEEN',14,13),('KITCHEN',30,5),('PRAYER ROOM',41,5),('LOBBY',37,15),('STORE',35,23.4),('TOILET',2,23.4)): p.text(t,x,y,.6)
    if kind != 'ground':
        for x in (8,16,24,38,42): p.window(x,0)
        for x in (8,16,24,34,40): p.window(x,26)
        p.window(0,13,1.8,90); p.window(48,15,1.8,90)
    p.save()

# ---------- Mall: Dolce Mall, Bahria Town Karachi. Outline, passages, atrium and cores traced from the published first floor; shop units, doors and stairs simplified. ----------
def mall(name, title, ground):
    d = json.load(open(os.path.join(os.path.dirname(__file__), 'mall-outline.json')))
    p = Plan(name, title, *d['size'], scale=20); p.outer(*d['outside'], t=.45)
    for w in d['walls']: p.wall(*w, t=.3)
    for x, y, w, a in d['doors']: p.door(x, y, w, a)
    for x, y, w, a in d['street'] if ground else []: p.gap(x, y, w, a, 1.4); p.door(x, y, w, a)
    for x, y, t in d['stairs']:
        if t == 'LOBBY': p.stair(x - 1.9, y - 2.6, 1.8, 11, .09); p.text(t, x, y + 2.2, .9)
        else: p.text(t, x, y, 1.1)
    for x, y, t in d['names']: p.text(t, x, y + .4, 1.1)
    p.save()

if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    office_typical(); office_ground(); flats('apartments-typical-floor', 'APARTMENT BUILDING: TYPICAL UPPER FLOOR PLAN'); flats_ground()
    school('school-ground-floor', 'SCHOOL: GROUND FLOOR PLAN', ('CLASSROOM 1','CLASSROOM 2','CLASSROOM 3','OFFICE','TOILET'), True)
    school('school-first-floor', 'SCHOOL: FIRST FLOOR PLAN', ('CLASSROOM 4','CLASSROOM 5','CLASSROOM 6','LIBRARY','TOILET'), False)
    factory('factory-ground-floor', 'GARMENT FACTORY: GROUND FLOOR PLAN', 'ground'); factory('factory-first-and-second-floor', 'GARMENT FACTORY: TYPICAL UPPER FLOOR PLAN, 1ST AND 2ND', 'stitching'); factory('factory-third-floor', 'GARMENT FACTORY: THIRD FLOOR PLAN', 'canteen')
    mall('mall-ground-floor', 'SHOPPING MALL: GROUND FLOOR PLAN', True); mall('mall-typical-floor', 'SHOPPING MALL: TYPICAL UPPER FLOOR PLAN', False)
