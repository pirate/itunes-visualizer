// clang -O2 -framework Foundation field.m field.S -o /tmp/gforce-field
// /tmp/gforce-field /path/to/G-Force.bundle/Contents/MacOS/G-Force field.bin wrapper.bin
#import <Foundation/Foundation.h>
#include <dlfcn.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
extern int field_row(void *,void *,float *,float *,float *,int *,float *);
extern char field_row_end[];
static void put32(char *p,int o,int32_t v){memcpy(p+o,&v,4);}
static void putf(char *p,int o,float v){memcpy(p+o,&v,4);}
static void putp(char *p,int o,void *v){memcpy(p+o,&v,8);}
int main(int argc,char **argv){@autoreleasepool {
 if(argc!=4)return 2;
 void *library=dlopen(argv[1],RTLD_NOW|RTLD_LOCAL);if(!library){fprintf(stderr,"%s\n",dlerror());return 1;}
 Dl_info info;dladdr(dlsym(library,"GetSSVisualAPI"),&info);char*base=info.dli_fbase;
 FILE*out=fopen(argv[2],"wb"),*wrapper=fopen(argv[3],"wb");fwrite((void*)field_row,1,field_row_end-(char*)field_row,wrapper);fclose(wrapper);
 int sizes[]={4,7,31,128},steps[][3]={{1,1,1},{0,1,0},{1,0,1},{2,3,2}};
 for(int size=0;size<4;size++)for(int format=4;format<=6;format+=2)for(int polar=0;polar<2;polar++)for(int blend=0;blend<3;blend++)for(int step=0;step<4;step++) {
  int width=sizes[size],height=7,row=3,stride=(width&~3)*format,priorFormat=blend==2?6:4,priorStride=(width&~3)*priorFormat;
  char field[0xc0]={0},prior[0xc0]={0};uint8_t *dest=malloc(stride*height+8),*old=malloc(priorStride*height+8);memset(dest,0xa5,stride*height+8);
  for(int i=0;i<priorStride*height+8;i++)old[i]=(i*73+29)&255;
  float x[384],y[384],z[384];for(int i=0;i<384;i++){x[i]=(i%41-20)/7.0f;y[i]=(i%31-15)/3.0f;z[i]=((i%9)-2)/5.0f;}
  put32(field,0x28,format);put32(field,0x78,row);field[0x7c]=polar;putf(field,0x8c,.013f);put32(field,0x94,width);put32(field,0x98,height);put32(field,0x9c,stride);putp(field,0xa0,dest);putp(field,0xa8,blend?z:NULL);putp(field,0xb0,prior);putf(field,0xb8,1.37f);
  put32(prior,0x28,priorFormat);put32(prior,0x9c,priorStride);putp(prior,0xa0,old);
  float geometry[]={.317f,.017f,.013f};int result=field_row(base+0x14db28,field,x,y,z,steps[step],geometry);
  fwrite(&result,4,1,out);fwrite(field+0x78,4,1,out);fwrite(dest,1,stride*height+8,out);free(old);free(dest);
 }
 fclose(out);return 0;
}}
