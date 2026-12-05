# Renders the GETUP! onboarding stage. Run:
#   Blender -b -P blender/stage.py -- <bunny.glb> <out_dir>
# Output: stage_0..4.png (transparent bg, phone screen = transparent hole) + screen.json
import bpy, sys, json, math, os
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view

argv = sys.argv[sys.argv.index('--') + 1:]
GLB, OUT = argv[0], argv[1]
os.makedirs(OUT, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene

def mat(name, color, rough=0.6, metal=0.0, emit=None, strength=0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if emit:
        b.inputs['Emission Color'].default_value = (*emit, 1); b.inputs['Emission Strength'].default_value = strength
    return m

def hexc(h):
    h = h.lstrip('#'); c = [int(h[i:i+2], 16) / 255 for i in (0, 2, 4)]
    return tuple(((x + 0.055) / 1.055) ** 2.4 if x > 0.04045 else x / 12.92 for x in c)

def bevel(o, w=0.05, seg=6):
    m = o.modifiers.new('bev', 'BEVEL'); m.width = w; m.segments = seg; m.limit_method = 'NONE'
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.shade_smooth()

def add(o, m): o.data.materials.append(m); return o

# --- platform disc
bpy.ops.mesh.primitive_cylinder_add(vertices=128, radius=2.7, depth=0.28, location=(0, 0.2, -0.14))
disc = bpy.context.object; bevel(disc, 0.08); add(disc, mat('disc', hexc('#2B2522'), 0.75))
for i, (x, y, r) in enumerate([(-2.2, -0.9, .12), (-1.9, -1.3, .08), (2.1, -1.1, .1), (1.5, -1.6, .07), (2.4, -.4, .09), (-2.5, 0.2, .1)]):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=r, location=(x, y, r * .4))
    p = bpy.context.object; p.scale.z = .6; bpy.ops.object.shade_smooth(); add(p, mat(f'peb{i}', hexc('#3A322D'), .8))

# --- phone
PH_W, PH_H, PH_D = 1.5, 3.15, 0.13
TILT = math.radians(-6)
bpy.ops.mesh.primitive_cube_add(location=(0, 0.55, PH_H / 2 + 0.02))
phone = bpy.context.object; phone.scale = (PH_W / 2, PH_D / 2, PH_H / 2)
bpy.ops.object.transform_apply(scale=True); bevel(phone, 0.16, 10)
add(phone, mat('phone', hexc('#121417'), 0.35, 0.6))
phone.rotation_euler.x = TILT
# screen: holdout => transparent in the render; the app puts a live map behind it
SW, SH = PH_W - 0.12, PH_H - 0.12
bpy.ops.mesh.primitive_plane_add(size=1, location=(0, 0.55 - PH_D / 2 - 0.004, PH_H / 2 + 0.02), rotation=(math.radians(90), 0, 0))
scr = bpy.context.object; scr.scale = (SW, SH, 1); bpy.ops.object.transform_apply(scale=True)
hold = bpy.data.materials.new('holdout'); hold.use_nodes = True
nt = hold.node_tree; nt.nodes.clear()
h = nt.nodes.new('ShaderNodeHoldout'); o = nt.nodes.new('ShaderNodeOutputMaterial'); nt.links.new(h.outputs[0], o.inputs[0])
scr.data.materials.append(hold)
scr.parent = phone; scr.matrix_parent_inverse = phone.matrix_world.inverted()
# rotate screen about phone pivot along with phone
bpy.context.view_layer.update()

# --- mushroom trees
def tree(x, y, h, r, name):
    bpy.ops.mesh.primitive_cylinder_add(radius=.05, depth=h, location=(x, y, h / 2))
    t = bpy.context.object; add(t, mat(name + 't', hexc('#3B2A22'), .8)); bpy.ops.object.shade_smooth()
    bpy.ops.mesh.primitive_uv_sphere_add(segments=64, ring_count=32, radius=r, location=(x, y, h))
    c = bpy.context.object; c.scale.z = .55
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='DESELECT'); bpy.ops.object.mode_set(mode='OBJECT')
    for v in c.data.vertices: v.select = v.co.z < -0.02
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.delete(type='VERT'); bpy.ops.object.mode_set(mode='OBJECT')
    so = c.modifiers.new('s', 'SOLIDIFY'); so.thickness = .06
    bpy.ops.object.shade_smooth(); add(c, mat(name + 'c', hexc('#4A3328'), .7))
tree(-2.2, 1.45, 1.15, .7, 'tl'); tree(2.2, 1.5, 1.55, .8, 'tr')

# --- credit token (like a race medal): capsule with "500"
bpy.ops.mesh.primitive_uv_sphere_add(segments=64, ring_count=32, radius=1, location=(0.45, -0.05, 0.5))
tok = bpy.context.object; tok.scale = (.34, .1, .48); bpy.ops.object.transform_apply(scale=True)
bpy.ops.object.shade_smooth(); add(tok, mat('token', hexc('#C9C6D0'), .25, .9))
tok.rotation_euler = (math.radians(-8), 0, math.radians(-10))
bpy.ops.object.text_add(location=(0.45, -0.13, 0.48), rotation=(math.radians(82), 0, math.radians(-10)))
tx = bpy.context.object; tx.location.y = -0.45; tx.data.body = '500'; tx.data.align_x = 'CENTER'; tx.data.align_y = 'CENTER'
tx.data.size = .26; tx.data.extrude = .012; add(tx, mat('txt', hexc('#15161A'), .4))

# --- bottle
bpy.ops.mesh.primitive_cylinder_add(radius=.09, depth=.5, location=(1.2, 0.05, .25))
bt = bpy.context.object; bevel(bt, .03); add(bt, mat('bottle', hexc('#F07A22'), .35))
bpy.ops.mesh.primitive_cylinder_add(radius=.06, depth=.07, location=(1.2, 0.05, .535))
add(bpy.context.object, mat('cap', hexc('#F2EEE8'), .5))

# --- bunny (Higgsfield / Meshy GLB)
bpy.ops.import_scene.gltf(filepath=GLB)
objs = [o for o in bpy.context.selected_objects]
bpy.ops.object.empty_add(location=(0, 0, 0)); root = bpy.context.object
for o in objs:
    if o.parent is None: o.parent = root
bpy.context.view_layer.update()
pts = [o.matrix_world @ Vector(c) for o in objs if o.type == 'MESH' for c in o.bound_box]
minz = min(p.z for p in pts); maxz = max(p.z for p in pts)
cx = (min(p.x for p in pts) + max(p.x for p in pts)) / 2; cy = (min(p.y for p in pts) + max(p.y for p in pts)) / 2
s = 1.25 / (maxz - minz)
for o in objs:
    if o.parent == root: o.location -= Vector((cx, cy, minz))
root.scale = (s, s, s)

# --- lights + world
def light(kind, loc, energy, color, size=2, rot=None):
    bpy.ops.object.light_add(type=kind, location=loc)
    l = bpy.context.object; l.data.energy = energy; l.data.color = color
    if kind == 'AREA': l.data.size = size
    d = Vector((0, 0.3, 0.9)) - Vector(loc); l.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    return l
light('AREA', (-3, -4, 5), 900, (1, .96, .92), 4)       # key
light('AREA', (3.5, -2, 2.5), 300, (1, .8, .7), 3)       # warm fill
light('AREA', (0, 4, 4), 900, (.35, .9, 1), 5)           # teal rim
light('AREA', (0, -2, 6), 250, (1, 1, 1), 6)             # top soft
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True
w.node_tree.nodes['Background'].inputs[0].default_value = (0.02, 0.09, 0.1, 1)
w.node_tree.nodes['Background'].inputs[1].default_value = 0.6

# --- camera
bpy.ops.object.camera_add(location=(0, -8.2, 3.1))
cam = bpy.context.object; sc.camera = cam; cam.data.lens = 46
cam.rotation_euler = (Vector((0, 0.3, 1.25)) - cam.location).to_track_quat('-Z', 'Y').to_euler()

# --- render settings
try: sc.render.engine = 'BLENDER_EEVEE'
except TypeError: sc.render.engine = 'BLENDER_EEVEE_NEXT'
sc.render.resolution_x, sc.render.resolution_y = 1000, 1000
sc.render.film_transparent = True
sc.render.image_settings.file_format = 'PNG'; sc.render.image_settings.color_mode = 'RGBA'
try: sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Medium High Contrast'
except Exception: pass
try: sc.eevee.taa_render_samples = 64; sc.eevee.use_shadows = True; sc.eevee.use_raytracing = True
except Exception: pass

# screen corners in image space (0..1, top-left origin)
bpy.context.view_layer.update()
mw = scr.matrix_world
corners = []
for v in scr.data.vertices:
    p = world_to_camera_view(sc, cam, mw @ v.co); corners.append((p.x, 1 - p.y))
# order TL, TR, BR, BL
cxm = sum(c[0] for c in corners) / 4; cym = sum(c[1] for c in corners) / 4
def q(c): return (0 if c[1] < cym else 2) + (0 if c[0] < cxm else 1) if c[1] < cym else (3 if c[0] < cxm else 2)
order = sorted(corners, key=lambda c: (0 if c[1] < cym and c[0] < cxm else 1 if c[1] < cym else 2 if c[0] >= cxm else 3))
json.dump({'w': sc.render.resolution_x, 'h': sc.render.resolution_y, 'corners': order}, open(os.path.join(OUT, 'screen.json'), 'w'), indent=1)

# --- running loop: bunny hops laps around the phone (seamless loop)
N = 72
sc.frame_start, sc.frame_end = 1, N
sc.render.fps = 24
sc.render.resolution_x = sc.render.resolution_y = 640
sc.render.image_settings.file_format = 'WEBP'; sc.render.image_settings.color_mode = 'RGBA'; sc.render.image_settings.quality = 82
CX, CY, RX, RY, HOPS = 0.0, 0.25, 2.0, 1.08, 9
for f in range(N + 1):
    t = f / N; a = -math.pi / 2 + 2 * math.pi * t           # start front-centre, run counter-clockwise
    x, y = CX + RX * math.cos(a), CY + RY * math.sin(a)
    dx, dy = -RX * math.sin(a), RY * math.cos(a)             # tangent = facing direction
    ph = (t * HOPS) % 1.0
    hop = math.sin(math.pi * ph)
    root.location = (x, y, 0.32 * hop)
    face = math.atan2(dy, dx) - math.pi / 2                  # Meshy model faces +Y
    root.rotation_euler = (math.radians(12) * hop, 0, face)
    sq = 1 - 0.12 * (1 - hop) ** 4                           # squash on landing
    root.scale = (s * (2 - sq), s * (2 - sq), s * sq)
    for prop in ('location', 'rotation_euler', 'scale'):
        root.keyframe_insert(prop, frame=f + 1)
sc.render.filepath = os.path.join(OUT, 'run_')
bpy.ops.render.render(animation=True)
print('DONE', order)
