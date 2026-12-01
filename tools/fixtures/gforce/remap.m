// Compile with clang -O2 -framework Foundation remap.m -o /tmp/gforce-remap.
// Pass the original bundle executable and output filename to regenerate bytes.
#import <Foundation/Foundation.h>
#include <dlfcn.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
static uint32_t state=598;static uint32_t next(void){return state=state*1664525u+1013904223u;}
static void pointer(void*p,size_t o,void*v){memcpy((char*)p+o,&v,8);}
static void integer(void*p,size_t o,int v){memcpy((char*)p+o,&v,4);}
static void coordinate(uint8_t*p,int value,int size){if(size==4){int16_t v=value;memcpy(p,&v,2);}else{p[1]=value;p[2]=value>>8;p[3]=value>>16;}}
int main(int argc,char**argv){@autoreleasepool{
 if(argc!=3)return 2;void*library=dlopen(argv[1],RTLD_NOW|RTLD_LOCAL);if(!library){fprintf(stderr,"%s\n",dlerror());return 1;}Dl_info info;dladdr(dlsym(library,"GetSSVisualAPI"),&info);
 void(*run)(void*)=(void*)((char*)info.dli_fbase+0x14e458);FILE*out=fopen(argv[2],"wb");if(!out)return 1;
 int widths[]={1,2,3,4,7,16,31,64,129},weights[]={0,1,1023,2048,4095,4096};
 for(int format=4;format<=6;format+=2)for(int morph=0;morph<2;morph++)for(int wi=0;wi<9;wi++)for(int mi=0;mi<6;mi++){
  int width=widths[wi],height=3+mi*3,sw=format==6?2053:53,sh=23,ss=sw+5,ds=width+7,first=mi%2,last=height-(mi%3==0),fs=(width&~3)*format;
  uint8_t*src=malloc(ss*sh),*dst=malloc(ds*height),*field=calloc(1,fs*height+8),*prior=calloc(1,fs*height+8);
  for(int i=0;i<ss*sh;i++)src[i]=next()>>24;memset(dst,0xa7,ds*height);
  for(int which=0;which<2;which++)for(int y=0;y<height;y++)for(int x=0;x<(width&~3);x++){
   uint8_t*p=(which?prior:field)+y*fs+x*format;int unit=format==4?16:256;
   int cx=(int)(next()%((sw+4)*unit))-2*unit,cy=(int)(next()%((sh+4)*unit))-2*unit;
   // Include exact zero, integer and last-bilinear-neighbor boundaries.
   if(x%13==0)cx=0;if(x%17==0)cy=(sh-1)*unit-1;
   coordinate(p,cx,format);coordinate(p+(format==4?2:3),cy,format);
  }
  uint8_t section[0x1c0]={0},owner[0x630]={0},f[0xa8]={0},prev[0xa8]={0},si[0x20]={0},di[0x20]={0};
  integer(si,4,ss);integer(si,8,sw);integer(si,12,sh);pointer(si,0x14,src);integer(di,4,ds);integer(di,8,width);integer(di,12,height);pointer(di,0x14,dst);
  integer(f,0x28,format);integer(f,0x9c,fs);pointer(f,0xa0,field);integer(prev,0x28,format);integer(prev,0x9c,fs);pointer(prev,0xa0,prior);
  pointer(owner,0x618,f);if(morph)pointer(owner,0x628,prev);pointer(section,0x50,si);pointer(section,0x58,di);integer(section,0x60,first);integer(section,0x64,last);integer(section,0x78,weights[mi]);pointer(section,0x80,owner);
  run(section);if(section[0x1b8])return 3;fwrite(dst,1,ds*height,out);
  free(src);free(dst);free(field);free(prior);
 }
 fclose(out);return 0;
}}
