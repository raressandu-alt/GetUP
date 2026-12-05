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

# --- phone: titanium frame, black glass bezel, rounded screen (holdout), dynamic island, side buttons
PH_W, PH_H, PH_D = 1.62, 3.32, 0.15
PY, PZ = 0.55, PH_H / 2 + 0.06            # centre of the phone
FRONT = PY - PH_D / 2
def rbox(name, w, d, h, loc, radius, m, seg=14):
    bpy.ops.mesh.primitive_cube_add(location=loc)
    o = bpy.context.object; o.name = name; o.scale = (w / 2, d / 2, h / 2)
    bpy.ops.object.transform_apply(scale=True)
    bv = o.modifiers.new('bev', 'BEVEL'); bv.width = radius; bv.segments = seg; bv.limit_method = 'ANGLE'
    bpy.context.view_layer.objects.active = o; bpy.ops.object.shade_smooth()
    o.data.materials.append(m); return o
titan = mat('titan', hexc('#B4BAC2'), 0.22, 1.0)
glass = mat('glass', hexc('#050506'), 0.06, 0.0)
rbox('frame', PH_W, PH_D, PH_H, (0, PY, PZ), 0.24, titan)
rbox('bezel', PH_W - 0.05, 0.012, PH_H - 0.05, (0, FRONT - 0.004, PZ), 0.22, glass)
SW, SH, SR = PH_W - 0.17, PH_H - 0.17, 0.17   # screen size + corner radius
hold = bpy.data.materials.new('holdout'); hold.use_nodes = True
nt = hold.node_tree; nt.nodes.clear()
h = nt.nodes.new('ShaderNodeHoldout'); o = nt.nodes.new('ShaderNodeOutputMaterial'); nt.links.new(h.outputs[0], o.inputs[0])
SY = FRONT - 0.012
scr = rbox('screen', SW, 0.004, SH, (0, SY, PZ), SR, hold, 16)
rbox('island', 0.42, 0.004, 0.12, (0, SY - 0.004, PZ + SH / 2 - 0.15), 0.059, glass, 10)
for zz, hh in ((0.75, 0.32), (0.32, 0.32)):
    rbox('btnL', 0.03, 0.06, hh, (-PH_W / 2 - 0.012, PY, PZ + zz), 0.012, titan, 4)
rbox('btnR', 0.03, 0.06, 0.5, (PH_W / 2 + 0.012, PY, PZ + 0.55), 0.012, titan, 4)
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

# --- reward medal: pink metal rim, enamel face, embossed "500 CREDITS", gold studs, glow ring, stand
bpy.ops.object.empty_add(location=(0, 0, 0)); medal = bpy.context.object
def part(o):
    o.parent = medal; return o
pinkmetal = mat('pinkmetal', hexc('#FF2E86'), 0.22, 0.85)
enamel = mat('enamel', hexc('#FFF1F7'), 0.32, 0.0)
gold = mat('gold', hexc('#FFC53D'), 0.2, 1.0)
glow = mat('glow', hexc('#FF5FA2'), 0.5, 0.0, emit=hexc('#FF5FA2'), strength=6)
R90 = (math.radians(90), 0, 0)
bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=0.5, depth=0.14, rotation=R90)
o = bpy.context.object; bevel(o, 0.035, 6); o.data.materials.append(pinkmetal); part(o)
bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=0.41, depth=0.17, rotation=R90)
o = bpy.context.object; bevel(o, 0.02, 4); o.data.materials.append(enamel); part(o)
bpy.ops.mesh.primitive_torus_add(major_radius=0.56, minor_radius=0.012, rotation=R90, location=(0, 0.03, 0))
o = bpy.context.object; o.data.materials.append(glow); part(o)
for k in range(12):
    a2 = 2 * math.pi * k / 12
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.026, location=(0.455 * math.cos(a2), -0.075, 0.455 * math.sin(a2)))
    o = bpy.context.object; bpy.ops.object.shade_smooth(); o.data.materials.append(gold); part(o)
def label(body, size, z, m, extrude=0.016):
    bpy.ops.object.text_add(location=(0, -0.087, z), rotation=R90)
    t = bpy.context.object; t.data.body = body; t.data.align_x = 'CENTER'; t.data.align_y = 'CENTER'
    t.data.size = size; t.data.extrude = extrude; t.data.bevel_depth = 0.004; t.data.materials.append(m); part(t)
label('500', 0.3, 0.04, pinkmetal)
label('CREDITS', 0.075, -0.17, mat('ink', hexc('#2A1020'), 0.4))
bpy.ops.mesh.primitive_uv_sphere_add(radius=0.07, location=(0, -0.08, 0.3))   # little gem on top
o = bpy.context.object; bpy.ops.object.shade_smooth(); o.scale.y = 0.6; o.data.materials.append(gold); part(o)
medal.location = (1.18, 0.12, 0.66); medal.rotation_euler = (math.radians(-6), 0, math.radians(-22))
bpy.ops.mesh.primitive_cylinder_add(vertices=64, radius=0.28, depth=0.1, location=(1.18, 0.15, 0.05))
o = bpy.context.object; bevel(o, 0.03); o.data.materials.append(mat('stand', hexc('#1C1A1E'), 0.3, 0.8))
bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=0.05, depth=0.12, location=(1.18, 0.15, 0.13))
o = bpy.context.object; o.data.materials.append(pinkmetal)

# --- bottle
bpy.ops.mesh.primitive_cylinder_add(radius=.09, depth=.5, location=(-1.15, 0.15, .25))
bt = bpy.context.object; bevel(bt, .03); add(bt, mat('bottle', hexc('#F07A22'), .35))
bpy.ops.mesh.primitive_cylinder_add(radius=.06, depth=.07, location=(-1.15, 0.15, .535))
add(bpy.context.object, mat('cap', hexc('#F2EEE8'), .5))

# --- bunny (Higgsfield / Meshy GLB, static plush)
bpy.ops.import_scene.gltf(filepath=GLB)
objs = [o for o in bpy.context.selected_objects]
bpy.ops.object.empty_add(location=(0, 0, 0)); body = bpy.context.object      # pivot at the feet
for o in objs:
    if o.parent is None: o.parent = body
bpy.context.view_layer.update()
pts = [o.matrix_world @ Vector(c) for o in objs if o.type == 'MESH' for c in o.bound_box]
minz = min(p.z for p in pts); maxz = max(p.z for p in pts)
cx = (min(p.x for p in pts) + max(p.x for p in pts)) / 2; cy = (min(p.y for p in pts) + max(p.y for p in pts)) / 2
for o in objs:
    if o.parent == body: o.location -= Vector((cx, cy, minz))
s = 1.5 / (maxz - minz)
body.scale = (s, s, s)
bpy.ops.object.empty_add(location=(0, 0, 0)); root = bpy.context.object      # walk path
body.parent = root
ACTION = None

# --- lights + world
def light(kind, loc, energy, color, size=2, rot=None):
    bpy.ops.object.light_add(type=kind, location=loc)
    l = bpy.context.object; l.data.energy = energy; l.data.color = color
    if kind == 'AREA': l.data.size = size
    d = Vector((0, 0.3, 0.9)) - Vector(loc); l.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    return l
light('AREA', (-3, -4, 5), 900, (1, .96, .92), 4)       # key
light('AREA', (3.5, -2, 2.5), 320, (1, .7, .85), 3)      # soft pink fill
light('AREA', (0, 4, 4), 1100, (1, .35, .65), 5)          # pink rim
light('AREA', (0, -2, 6), 250, (1, 1, 1), 6)             # top soft
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True
w.node_tree.nodes['Background'].inputs[0].default_value = (0.12, 0.02, 0.06, 1)
w.node_tree.nodes['Background'].inputs[1].default_value = 0.6

# --- camera
bpy.ops.object.camera_add(location=(0, -8.2, 3.1))
cam = bpy.context.object; sc.camera = cam; cam.data.lens = 52
cam.rotation_euler = (Vector((0, 0.3, 1.25)) - cam.location).to_track_quat('-Z', 'Y').to_euler()

# --- render settings
try: sc.render.engine = 'BLENDER_EEVEE'
except TypeError: sc.render.engine = 'BLENDER_EEVEE_NEXT'
sc.render.resolution_x, sc.render.resolution_y = 1000, 1000
sc.render.film_transparent = True
sc.render.image_settings.file_format = 'PNG'; sc.render.image_settings.color_mode = 'RGBA'
try: sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Medium High Contrast'
except Exception: pass
try: sc.eevee.taa_render_samples = 96; sc.eevee.use_shadows = True; sc.eevee.use_raytracing = True
except Exception: pass

# screen corners in image space (0..1, top-left origin) + corner radius, for the live map in the app
bpy.context.view_layer.update()
def proj(x, z):
    p = world_to_camera_view(sc, cam, Vector((x, SY - 0.002, z))); return (p.x, 1 - p.y)
order = [proj(-SW / 2, PZ + SH / 2), proj(SW / 2, PZ + SH / 2), proj(SW / 2, PZ - SH / 2), proj(-SW / 2, PZ - SH / 2)]
island = [proj(-0.21, PZ + SH / 2 - 0.09), proj(0.21, PZ + SH / 2 - 0.21)]
json.dump({'corners': order, 'radius': SR / SW, 'island': island}, open(os.path.join(OUT, 'screen.json'), 'w'), indent=1)

# --- walk loop: plush waddle toward the viewer (front-left of the stage), seamless 48 frames
N = 48
sc.frame_start, sc.frame_end = 1, N
sc.render.fps = 24
sc.render.resolution_x = sc.render.resolution_y = 820
sc.render.image_settings.file_format = 'WEBP'; sc.render.image_settings.color_mode = 'RGBA'; sc.render.image_settings.quality = 90
STEPS = 4
for f in range(N + 1):
    t = f / N; ph = 2 * math.pi * STEPS * t / 2          # one sway period = two steps
    step = abs(math.sin(math.pi * STEPS * t))            # 0 at each footfall
    root.location = (-1.0 + 0.10 * math.sin(2 * math.pi * t), -0.72 + 0.06 * math.sin(4 * math.pi * t), 0.07 * step)
    root.rotation_euler = (math.radians(4 * step),                     # lean into the step
                           math.radians(9 * math.sin(ph)),             # rock left / right
                           math.radians(14 + 6 * math.sin(ph)))        # face the camera, slight turn per step
    sq = 1 - 0.06 * (1 - step) ** 3                                    # tiny squash on footfall
    body.scale = (s * (2 - sq), s * (2 - sq), s * sq)
    for o, props in ((root, ('location', 'rotation_euler')), (body, ('scale',))):
        for prop in props: o.keyframe_insert(prop, frame=f + 1)
sc.render.filepath = os.path.join(OUT, 'run_')
if os.environ.get('ONE'): sc.frame_start = sc.frame_end = int(os.environ['ONE'])
bpy.ops.render.render(animation=True)
print('DONE', order)
