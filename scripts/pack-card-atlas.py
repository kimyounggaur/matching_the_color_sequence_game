"""Pack the visible GLB slot layers into efficient WebP sprite atlases.

Only offline generation requires Python, NumPy, SciPy and Pillow with WebP.
Run after render-card-atlas.py:
    python scripts/pack-card-atlas.py /tmp/card-atlas assets/remaster

The base contains neutral details and real shadowing. Each sprite is a spatially
bounded patch of an actual Cycles colorway render, masked by the GLB geometry.
"""
from itertools import permutations
from pathlib import Path
import json
import sys

from PIL import Image, ImageDraw
import numpy as np
from scipy.ndimage import distance_transform_edt, binary_fill_holes

RENDERS=Path(sys.argv[1])
OUT=Path(sys.argv[2])
OUT.mkdir(parents=True,exist_ok=True)
IDS=np.array([(255,0,0),(0,255,0),(0,0,255),(255,255,0),(255,0,255)],dtype=np.int16)
DIGITS='12345'

def clean(path):
    """Small edge-aware filter smooths Monte Carlo sampling noise."""
    im=Image.open(path).convert('RGBA')
    a=np.asarray(im).astype(np.float32)/255
    rgb=a[:,:,:3]; alpha=a[:,:,3:4]; h,w=alpha.shape[:2]
    pad=np.pad(rgb,((2,2),(2,2),(0,0)),mode='edge')
    apad=np.pad(alpha,((2,2),(2,2),(0,0)),mode='edge')
    acc=np.zeros_like(rgb); weights=np.zeros_like(alpha)
    for dy in range(-2,3):
        for dx in range(-2,3):
            s=pad[2+dy:2+dy+h,2+dx:2+dx+w]
            sa=apad[2+dy:2+dy+h,2+dx:2+dx+w]
            diff=np.mean((s-rgb)**2,axis=2,keepdims=True)
            weight=np.exp(-(dx*dx+dy*dy)/(2*1.35**2)-diff/(2*.075**2))*np.exp(-((sa-alpha)**2)/(2*.06**2))
            acc+=s*weight; weights+=weight
    result=np.concatenate((rgb*.12+acc/np.maximum(weights,1e-6)*.88,alpha),axis=2)
    return Image.fromarray(np.round(np.clip(result,0,1)*255).astype('uint8'),'RGBA')

def decode_masks(path):
    encoded=np.array(Image.open(path).convert('RGB'),dtype=np.int16)
    # Use only exact, strong ID pixels as the cores. Geometry intersections
    # and antialiasing mixtures are assigned to their nearest valid core.
    cores=[binary_fill_holes(np.max(np.abs(encoded-color),axis=2)<16) for color in IDS]
    assert all(np.count_nonzero(core)>100 for core in cores), 'Missing geometry ID'
    distances=np.stack([distance_transform_edt(~core) for core in cores])
    nearest=np.argmin(distances,axis=0)
    masks=[]
    for i,d in enumerate(distances):
        # Preserve fully all anti-aliased silhouette pixels. A short feather
        # on adjacent neutral geometry makes the baked shadow transition soft.
        alpha=np.round(np.clip((4.0-d)/1.5,0,1)*255).astype(np.uint8)
        alpha[nearest!=i]=0
        masks.append(Image.fromarray(alpha,'L'))
    return masks,cores

def compose(base,atlas,slots,order):
    im=base.copy()
    for slot,digit in zip(slots,order):
        x,y,w,h=(slot[k] for k in ('x','y','w','h'))
        sx,sy=slot['colors'][digit]
        im.alpha_composite(atlas.crop((sx,sy,sx+w,sy+h)),(x,y))
    return im

def pack(kind):
    variants={d:clean(RENDERS/f'{kind}-{d}.png') for d in DIGITS}
    width,height=variants['1'].size
    assert all(im.size==(width,height) for im in variants.values())
    masks,cores=decode_masks(RENDERS/f'{kind}-mask.png')
    assert all(m.size==(width,height) for m in masks)
    bboxes=[m.getbbox() for m in masks]
    # Leave padding between source rectangles for GPU/raster sampling safety.
    stride=max(b[2]-b[0] for b in bboxes)+4
    atlas=Image.new('RGBA',(stride*5,sum(b[3]-b[1]+4 for b in bboxes)))
    slots=[]; sy=2
    for mask,box in zip(masks,bboxes):
        x,y,x1,y1=box; w,h=x1-x,y1-y
        slot=dict(x=x,y=y,w=w,h=h,colors={})
        for i,d in enumerate(DIGITS):
            sx=i*stride+2
            rect=variants[d].crop(box)
            rect.putalpha(mask.crop(box))
            atlas.paste(rect,(sx,sy))
            slot['colors'][d]=[sx,sy]
        slots.append(slot); sy+=h+4
    # Neutral shading from black base keeps all non-slot geometry, background
    # and occluding details. Every silhouette is covered by each rendered patch.
    base=variants['4']
    basefile=f'{kind}-base.webp'
    atlasfile=f'{kind}-atlas.webp'
    base.save(OUT/basefile,lossless=True,method=6)
    atlas.save(OUT/atlasfile,lossless=True,method=6,exact=True)
    # Verify actual delivered images, not intermediate arrays. For every one
    # of the 120 permutations, each visible slot core reproduces the correct
    # rendered color and other slots' patches cannot overwrite it.
    base=Image.open(OUT/basefile).convert('RGBA')
    atlas=Image.open(OUT/atlasfile).convert('RGBA')
    orders=tuple(permutations(DIGITS))
    for order in orders:
        im=compose(base,atlas,slots,order)
        result=np.asarray(im)
        for i,d in enumerate(order):
            core=cores[i]
            source=np.asarray(variants[d])
            assert np.array_equal(result[core,:3],source[core,:3]), (kind,order,i)
    # Save a review sheet in the temp render directory (not runtime assets).
    examples=['12345','54321','31452','45231','24153']
    sw,sh=round(width*.50),round(height*.50)
    sample=Image.new('RGB',(sw*len(examples),sh+42),'#F8F3E7')
    draw=ImageDraw.Draw(sample)
    for i,order in enumerate(examples):
        im=compose(base,atlas,slots,order).resize((sw,sh),Image.Resampling.LANCZOS)
        sample.paste(im,(i*sw,0),im)
        draw.text((i*sw+10,sh+12),order,fill='#2b2238')
    sample.save(RENDERS/f'{kind}-review.jpg',quality=95)
    print(kind,width,height,'atlas',atlas.size,'bytes',sum((OUT/f).stat().st_size for f in (basefile,atlasfile)),'verified',len(orders),flush=True)
    return dict(width=width,height=height,base=basefile,atlas=atlasfile,slots=slots)

manifest={kind:pack(kind) for kind in ('rocket','caterpillar')}
(OUT/'cards.json').write_text(json.dumps(manifest,ensure_ascii=False,separators=(',',':'))+'\n',encoding='utf-8')
