// Compile with clang -O2 -framework Foundation palette.m -o /tmp/gforce-palette.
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
int main(int argc,char**argv){@autoreleasepool{
 if(argc!=3)return 2;void*library=dlopen(argv[1],RTLD_NOW|RTLD_LOCAL);if(!library){fprintf(stderr,"%s\n",dlerror());return 1;}Dl_info info;dladdr(dlsym(library,"GetSSVisualAPI"),&info);
 int(*run)(void*,void*,int)=(void*)((char*)info.dli_fbase+0x1bb038);FILE*out=fopen(argv[2],"wb");if(!out)return 1;
 int widths[]={0,1,2,3,4,7,16,31,64,129,256,1280};
 for(int wi=0;wi<12;wi++)for(int variant=0;variant<4;variant++){
  int width=widths[wi],height=variant*3+1,ss=width+3,ds=width*4+12;
  uint8_t*src=malloc(ss*height),*dst=malloc(ds*height);uint32_t colors[256];
  for(int i=0;i<256;i++)colors[i]=next();for(int i=0;i<ss*height;i++)src[i]=i%256;memset(dst,0xa7,ds*height);
  uint8_t si[0x30]={0},di[0x30]={0},palette[0x30]={0};
  integer(si,0,variant&1?0xa208:0x7208);integer(si,4,ss);integer(si,8,width);integer(si,12,height);pointer(si,0x14,src);pointer(si,0x1c,palette);
  integer(di,0,0x3920);integer(di,4,ds);integer(di,8,width);integer(di,12,height);pointer(di,0x14,dst);
  integer(palette,0,0x3920);integer(palette,8,256);pointer(palette,0x14,colors);
  int result=run(si,di,0x50001);if(result)return 3;fwrite(dst,1,ds*height,out);free(src);free(dst);
 }
 fclose(out);return 0;
}}
