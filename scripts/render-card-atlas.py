"""Render card color variants directly from the remaster GLB assets.

Run the offline preparation in Blender, then pack the materials with
pack-card-atlas.py. All slot colors and lighting are independent of gameplay.

Usage: blender -b -t 7 --python scripts/render-card-atlas.py -- assets/remaster/models /tmp/card-atlas [rocket|caterpillar|all]
"""
from pathlib import Path
import sys
import bpy
from mathutils import Vector

MODELS=Path(sys.argv[sys.argv.index('--')+1]).resolve()
OUT=Path(sys.argv[sys.argv.index('--')+2]).resolve()
MODE=sys.argv[sys.argv.index('--')+3] if len(sys.argv)>sys.argv.index('--')+3 else 'all'
OUT.mkdir(parents=True,exist_ok=True)
COLORS=['#E5352B','#2EA043','#2F7DE1','#1F1F1F','#F6C915']
IDS=[(1,0,0),(0,1,0),(0,0,1),(1,1,0),(1,0,1)]
RES=450

def srgb(x):
    return x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4

def hex_linear(code):
    return tuple(srgb(int(code[i:i+2],16)/255) for i in (1,3,5))+(1.0,)

def target(obj,point):
    obj.rotation_euler=(Vector(point)-obj.location).to_track_quat('-Z','Y').to_euler()

def area(name,pos,aim,energy,size,size_y):
    d=bpy.data.lights.new(name,'AREA'); d.energy=energy
    d.shape='RECTANGLE'; d.size=size; d.size_y=size_y
    obj=bpy.data.objects.new(name,d); bpy.context.collection.objects.link(obj)
    obj.location=pos; target(obj,aim)

def bounds(objs):
    bpy.context.view_layer.update()
    pts=[obj.matrix_world@Vector(v) for obj in objs for v in obj.bound_box]
    return [min(p[i] for p in pts) for i in range(3)],[max(p[i] for p in pts) for i in range(3)]

def render(scene,path):
    scene.render.filepath=str(path)
    bpy.ops.render.render(write_still=True)
    print('CARD_ATLAS_RENDER',path,flush=True)

def emission(name,rgb):
    mat=bpy.data.materials.new(name)
    mat.use_nodes=True
    nodes=mat.node_tree.nodes; nodes.clear()
    out=nodes.new('ShaderNodeOutputMaterial'); em=nodes.new('ShaderNodeEmission')
    em.inputs['Color'].default_value=(*rgb,1); em.inputs['Strength'].default_value=1
    mat.node_tree.links.new(em.outputs['Emission'],out.inputs['Surface'])
    return mat

def make(kind):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene=bpy.context.scene
    bpy.ops.import_scene.gltf(filepath=str(MODELS/(kind+'.glb')))
    objs=[o for o in bpy.context.scene.objects if o.type=='MESH']
    slots=[bpy.data.objects[f'{kind.upper()}_SLOT_{i:02}'] for i in range(1,6)]
    card=bpy.data.objects[kind.upper()+'_CARD_BASE']
    mn,mx=bounds([card]); w=mx[0]-mn[0]; h=mx[2]-mn[2]; cz=(mn[2]+mx[2])/2
    print('CARD_BOUNDS',kind,mn,mx,flush=True)
    scene.render.engine='CYCLES'
    scene.cycles.samples=24
    scene.cycles.use_denoising=False
    scene.cycles.use_adaptive_sampling=True
    scene.cycles.adaptive_threshold=.025
    scene.cycles.max_bounces=3
    scene.cycles.diffuse_bounces=1
    scene.cycles.glossy_bounces=2
    scene.cycles.transparent_max_bounces=6
    scene.render.film_transparent=True
    scene.render.image_settings.file_format='PNG'
    scene.render.image_settings.color_mode='RGBA'
    scene.render.image_settings.color_depth='8'
    scene.render.image_settings.compression=35
    scene.render.resolution_percentage=100
    scene.render.resolution_x,scene.render.resolution_y=(RES,int(RES*1.4)) if kind=='rocket' else (int(RES*1.4),RES)
    scene.view_settings.view_transform='Khronos PBR Neutral'
    world=bpy.data.worlds.new('Neutral studio'); scene.world=world; world.use_nodes=True
    bg=world.node_tree.nodes.get('Background'); bg.inputs[0].default_value=(.78,.78,.78,1); bg.inputs[1].default_value=.45
    span=max(w,h); distance=span*3.5; ss=span/3.8
    d=bpy.data.cameras.new('Studio orthographic'); d.type='ORTHO'; d.sensor_fit='HORIZONTAL'; d.ortho_scale=w*1.065
    camera=bpy.data.objects.new('Studio orthographic',d); bpy.context.collection.objects.link(camera)
    camera.location=(0,-distance,cz); target(camera,(0,0,cz)); scene.camera=camera
    area('Key softbox',(-3.3*ss,-5.2*ss,cz+4.7*ss),(0,0,cz),570*ss**2,3.4*ss,4.1*ss)
    area('Fill softbox',(3.7*ss,-4.4*ss,cz+1.2*ss),(0,0,cz),155*ss**2,4.5*ss,3.5*ss)
    area('Upper accent',(0,-1.6*ss,cz+5.3*ss),(0,0,cz),145*ss**2,3*ss,2*ss)
    # All original neutral decorations are retained at render time.
    material_sockets=[o.active_material.node_tree.nodes.get('Principled BSDF').inputs['Base Color'] for o in slots]
    for digit,code in enumerate(COLORS,1):
        for socket in material_sockets: socket.default_value=hex_linear(code)
        render(scene,OUT/f'{kind}-{digit}.png')
    # Exact visible geometry mask, including face/window occlusion. Neutral
    # decorations and the background emit black, each slot emits a distinct ID.
    neutral=emission('Mask-neutral',(0,0,0))
    idmats={slot.name:emission('Mask-slot-'+str(i+1),rgb) for i,(slot,rgb) in enumerate(zip(slots,IDS))}
    for obj in objs:
        obj.data.materials.clear(); obj.data.materials.append(idmats.get(obj.name,neutral))
    scene.cycles.samples=16
    scene.cycles.use_adaptive_sampling=False
    scene.cycles.max_bounces=0
    scene.view_settings.view_transform='Standard'
    render(scene,OUT/f'{kind}-mask.png')

for kind in ('rocket','caterpillar'):
    if MODE in ('all',kind): make(kind)
