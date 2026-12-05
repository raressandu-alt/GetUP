# Codex reward coin: scalloped "cloud" disc with a purple->blue gradient and an embossed ">_" on both faces.
# Renders a slow, seamless spin loop. Run:
#   Blender -b -P blender/coin.py -- assets/coin
import bpy, bmesh, sys, os, math
from mathutils import Vector

OUT = sys.argv[sys.argv.index('--') + 1:][0]
os.makedirs(OUT, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene

def srgb(h):
    h = h.lstrip('#'); c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(((x + 0.055) / 1.055) ** 2.4 if x > 0.04045 else x / 12.92 for x in c) + (1,)

# --- body: scalloped outline extruded along Y (coin faces the camera on -Y)
T = 0.24
bm = bmesh.new()
N = 256
verts = []
for k in range(N):
    a = 2 * math.pi * k / N
    r = 1 + 0.075 * math.cos(7 * a + 0.3)
    verts.append(bm.verts.new((r * math.cos(a), -T / 2, r * math.sin(a))))
face = bm.faces.new(verts)
ext = bmesh.ops.extrude_face_region(bm, geom=[face])
for v in [e for e in ext['geom'] if isinstance(e, bmesh.types.BMVert)]:
    v.co.y += T
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
me = bpy.data.meshes.new('coin'); bm.to_mesh(me); bm.free()
coin = bpy.data.objects.new('coin', me); sc.collection.objects.link(coin)
bv = coin.modifiers.new('bev', 'BEVEL'); bv.width = 0.07; bv.segments = 8; bv.limit_method = 'ANGLE'
for p in me.polygons: p.use_smooth = True
try: me.set_sharp_from_angle(angle=math.radians(40))
except Exception: pass

# gradient material (top lavender -> bottom electric blue), glossy like enamel
m = bpy.data.materials.new('codex'); m.use_nodes = True
nt = m.node_tree; b = nt.nodes['Principled BSDF']
tc = nt.nodes.new('ShaderNodeTexCoord'); sep = nt.nodes.new('ShaderNodeSeparateXYZ'); ramp = nt.nodes.new('ShaderNodeValToRGB')
nt.links.new(tc.outputs['Object'], sep.inputs[0]); nt.links.new(sep.outputs['Z'], ramp.inputs[0])
mr = nt.nodes.new('ShaderNodeMapRange'); mr.inputs['From Min'].default_value = -1.1; mr.inputs['From Max'].default_value = 1.1
nt.links.new(sep.outputs['Z'], mr.inputs['Value']); nt.links.new(mr.outputs['Result'], ramp.inputs[0])
ramp.color_ramp.elements[0].color = srgb('#2E3BFF'); ramp.color_ramp.elements[1].color = srgb('#A49CFF')
mid = ramp.color_ramp.elements.new(0.5); mid.color = srgb('#6F8BFF')
nt.links.new(ramp.outputs['Color'], b.inputs['Base Color'])
b.inputs['Roughness'].default_value = 0.22
try: b.inputs['Coat Weight'].default_value = 0.8; b.inputs['Coat Roughness'].default_value = 0.05
except KeyError: pass
me.materials.append(m)

# --- embossed ">_" (white), on the front and mirrored on the back so it reads from both sides
white = bpy.data.materials.new('white'); white.use_nodes = True
wb = white.node_tree.nodes['Principled BSDF']; wb.inputs['Base Color'].default_value = srgb('#FFFFFF'); wb.inputs['Roughness'].default_value = 0.3
try: wb.inputs['Emission Color'].default_value = srgb('#FFFFFF'); wb.inputs['Emission Strength'].default_value = 0.25
except KeyError: pass

def stroke(points, y, name):
    cu = bpy.data.curves.new(name, 'CURVE'); cu.dimensions = '3D'
    cu.bevel_depth = 0.075; cu.bevel_resolution = 6; cu.use_fill_caps = True
    sp = cu.splines.new('POLY'); sp.points.add(len(points) - 1)
    for i, (x, z) in enumerate(points): sp.points[i].co = (x, y, z, 1)
    ob = bpy.data.objects.new(name, cu); sc.collection.objects.link(ob); ob.data.materials.append(white)
    ob.parent = coin
    for x, z in (points[0], points[-1]):
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.075, location=(x, y, z)); cap = bpy.context.object
        bpy.ops.object.shade_smooth(); cap.data.materials.append(white); cap.parent = coin
    return ob

chev = [(-0.47, 0.29), (-0.29, 0.0), (-0.47, -0.29)]
under = [(0.07, -0.29), (0.47, -0.29)]
yf, yb = -T / 2 + 0.04, T / 2 - 0.04   # sunk into the face: raised ~4 cm, not a tube
stroke(chev, yf, 'chevF'); stroke(under, yf, 'underF')
stroke([(-x, z) for x, z in chev], yb, 'chevB'); stroke([(-x, z) for x, z in under], yb, 'underB')

# --- light + camera
def area(loc, energy, color, size):
    bpy.ops.object.light_add(type='AREA', location=loc); l = bpy.context.object
    l.data.energy = energy; l.data.color = color; l.data.size = size
    l.rotation_euler = (Vector((0, 0, 0)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
area((-2.5, -4, 3), 420, (1, 1, 1), 4)
area((3, -2, -1), 160, (0.8, 0.85, 1), 3)
area((0, 4, 2), 500, (1, 0.45, 0.75), 4)          # pink rim, matches the app
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True
w.node_tree.nodes['Background'].inputs[0].default_value = (0.35, 0.33, 0.5, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 0.7

bpy.ops.object.camera_add(location=(0, -7, 0.35)); cam = bpy.context.object; sc.camera = cam
cam.data.type = 'ORTHO'; cam.data.ortho_scale = 2.75
cam.rotation_euler = (Vector((0, 0, 0)) - cam.location).to_track_quat('-Z', 'Y').to_euler()

try: sc.render.engine = 'BLENDER_EEVEE'
except TypeError: sc.render.engine = 'BLENDER_EEVEE_NEXT'
try: sc.eevee.taa_render_samples = 96; sc.eevee.use_raytracing = True
except Exception: pass
try: sc.view_settings.view_transform = 'Standard'
except Exception: pass
sc.render.resolution_x = sc.render.resolution_y = 420
sc.render.film_transparent = True
sc.render.image_settings.file_format = 'WEBP'; sc.render.image_settings.color_mode = 'RGBA'; sc.render.image_settings.quality = 90

# --- slow seamless spin (+ a gentle bob/tilt so it feels like a floating coin)
FR = 96
sc.frame_start, sc.frame_end = 1, FR
for f in range(FR + 1):
    t = f / FR
    coin.rotation_euler = (math.radians(6 * math.sin(2 * math.pi * t)), 0, 2 * math.pi * t)
    coin.location = (0, 0, 0.06 * math.sin(2 * math.pi * t))
    coin.keyframe_insert('rotation_euler', frame=f + 1); coin.keyframe_insert('location', frame=f + 1)
for fc in (coin.animation_data.action.fcurves if hasattr(coin.animation_data.action, 'fcurves') else []):
    for kp in fc.keyframe_points: kp.interpolation = 'LINEAR'
if os.environ.get('ONE'): sc.frame_start = sc.frame_end = int(os.environ['ONE'])
sc.render.filepath = os.path.join(OUT, 'coin_')
bpy.ops.render.render(animation=True)
print('DONE')
