#!/usr/bin/env python3
"""衡图全屏首页视频：浅色等高线地形，慢推+天光扫过，零文字。6.3 设计参数。"""
import math, subprocess, sys
from pathlib import Path
import numpy as np
from PIL import Image

FPS, SECONDS = 30, 12
FRAMES = FPS * SECONDS
STOPS = [(0.0,(240,244,246)),(0.20,(222,233,238)),(0.45,(198,218,228)),(0.72,(168,196,214)),(0.92,(140,176,200))]
LINE = np.array((62,104,138),dtype=np.float32)

def base_color(z):
    zc=np.clip(z,0,0.92); out=np.zeros(z.shape+(3,),dtype=np.float32)
    for (z0,c0),(z1,c1) in zip(STOPS,STOPS[1:]):
        m=(zc>=z0)&(zc<=z1); t=np.where(m,(zc-z0)/max(z1-z0,1e-6),0)[...,None]
        out=np.where(m[...,None], np.array(c0)*(1-t)+np.array(c1)*t, out)
    return out

def render(width,height,framing,out_mp4,poster):
    xs=(np.arange(width)+0.5)/width*2-1
    ys=1-(np.arange(height)+0.5)/height*2
    aspect=width/height
    xg,yg=np.meshgrid(xs*aspect,ys)
    proc=subprocess.Popen(["ffmpeg","-y","-f","rawvideo","-pix_fmt","rgb24","-s",f"{width}x{height}","-r",str(FPS),"-i","-","-an","-c:v","libx264","-pix_fmt","yuv420p","-crf","20","-g","60","-movflags","+faststart",str(out_mp4)],stdin=subprocess.PIPE,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    cos26,sin26=math.cos(math.radians(26)),math.sin(math.radians(26))
    for f in range(FRAMES):
        q=f/FRAMES; th=2*math.pi*q
        zoom=1+0.048*(1-math.cos(th))/2
        X=xg*framing/zoom+0.11*math.sin(th)
        Y=yg*framing/zoom+0.032*(1-math.cos(th))
        u=X*cos26+Y*sin26; v=-X*sin26+Y*cos26
        d=v-0.10*np.sin(2.4*u)-0.045*np.sin(5*u+0.6)
        z=0.78*np.exp(-0.5*(d/0.30)**2)+0.16*np.exp(-0.5*((d+0.43)/0.32)**2)+0.028*np.sin(4.6*u+2.1*v)*np.exp(-0.5*(v/0.64)**2)
        rgb=base_color(z)
        # 法线明暗（数值梯度近似）
        gz_y,gz_x=np.gradient(z)
        shade=np.clip(1+(-gz_x*0.9+gz_y*1.1),0.92,1.08)[...,None]
        rgb=rgb*shade
        # 等高线 z=.15+.07k
        level=(z-0.12)/0.045
        dist=np.abs(level-np.round(level))
        grad=np.maximum(np.sqrt(gz_x**2+gz_y**2),1e-4)
        px_dist=dist*0.045/np.maximum(grad,1e-5)
        alpha=np.clip(1-px_dist/2.4,0,1)**1.5*(0.34+0.34*np.clip(z/0.92,0,1))
        alpha=np.where((level>=-0.5)&(level<=17.5),alpha,0)
        rgb=rgb*(1-alpha[...,None])+LINE*alpha[...,None]
        # 天光
        light_u=-1.26+2.52*q
        light=(math.sin(math.pi*q)**2)*np.exp(-0.5*((u-light_u)/0.40)**2)*np.exp(-0.5*(d/0.38)**2)
        rgb=rgb*(1-0.12*light[...,None])+255*0.12*light[...,None]
        # 节点
        for nu,nz in [(-0.18,0.71),(0.22,0.78)]:
            # 在 u≈nu 处找 z 最接近 nz 的 v 位置（近似：d 由 z 反解主脊）
            dd=0.30*math.sqrt(max(0.0,-2*math.log(max(nz/0.78,1e-3))))*(1 if nu>0 else -1)
            vv=dd+0.10*math.sin(2.4*nu)+0.045*math.sin(5*nu+0.6)
            X0=nu*cos26-vv*sin26; Y0=nu*sin26+vv*cos26
            px=((X0-0.11*math.sin(th))*zoom/framing/aspect+1)/2*width
            py=(1-((Y0-0.032*(1-math.cos(th)))*zoom/framing))/2*height
            r=2.5 if width>height else 3.0
            yy,xx=np.mgrid[max(0,int(py-12)):min(height,int(py+13)),max(0,int(px-12)):min(width,int(px+13))]
            g=np.exp(-0.5*(((xx-px)/r)**2+((yy-py)/r)**2))
            a=(0.55*g*(0.7+0.3*math.sin(math.pi*q)**2))[...,None]
            rgb[yy.min():yy.max()+1,xx.min():xx.max()+1]=rgb[yy.min():yy.max()+1,xx.min():xx.max()+1]*(1-a)+np.array((0,113,227),dtype=np.float32)*a
        frame=np.clip(rgb,0,255).astype(np.uint8)
        if f==0:
            Image.fromarray(frame).save(poster,quality=92)
        proc.stdin.write(frame.tobytes())
    proc.stdin.close(); proc.wait()
    print(out_mp4, proc.returncode)

if __name__=="__main__":
    pub=Path(__file__).resolve().parent.parent/"public"
    render(1600,900,1.00,pub/"hero.mp4",pub/"hero-poster.jpg")
    render(720,1440,0.82,pub/"hero-portrait.mp4",pub/"hero-poster-portrait.jpg")
