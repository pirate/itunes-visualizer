// clang -O2 -Wno-deprecated-declarations -framework Foundation -framework OpenGL colorizer.m -o /tmp/gforce-colorizer
// Arguments: original Resources/Shaders directory, output RGBA filename.
#import <Foundation/Foundation.h>
#include <OpenGL/OpenGL.h>
#include <OpenGL/gl.h>
#include <OpenGL/glext.h>
static GLuint shader(NSString *directory,NSString *name,GLenum type){
 NSString *source=[NSString stringWithContentsOfFile:[directory stringByAppendingPathComponent:name] encoding:NSUTF8StringEncoding error:NULL];
 for(NSString *include in @[@"predefs.vertex.glsl",@"predefs.pixel.glsl"]){NSString *text=[NSString stringWithContentsOfFile:[directory stringByAppendingPathComponent:include] encoding:NSUTF8StringEncoding error:NULL];source=[source stringByReplacingOccurrencesOfString:[NSString stringWithFormat:@"#include \"%@\"",include] withString:text];}
 source=[source stringByReplacingOccurrencesOfString:@"\r\n" withString:@"\n"];source=[source stringByReplacingOccurrencesOfString:@"\r" withString:@"\n"];
 source=[@"#define USE_VERTEX_COLOR 0\n#define USE_LIGHTING 0\n#define USE_TEX_MATRIX 0\n#define USE_FOG 0\n" stringByAppendingString:source];
 if(type==GL_FRAGMENT_SHADER)source=[@"#define USE_TEX 0\n" stringByAppendingString:source];
 const char *text=source.UTF8String;GLuint result=glCreateShader(type);glShaderSource(result,1,&text,NULL);glCompileShader(result);GLint ok;glGetShaderiv(result,GL_COMPILE_STATUS,&ok);if(!ok){char log[4096];glGetShaderInfoLog(result,sizeof log,NULL,log);fprintf(stderr,"%s\n",log);exit(3);}return result;
}
int main(int argc,char**argv){@autoreleasepool{
 if(argc!=3)return 2;CGLPixelFormatAttribute attributes[]={kCGLPFAAccelerated,kCGLPFAColorSize,24,0};CGLPixelFormatObj format;GLint count;CGLChoosePixelFormat(attributes,&format,&count);CGLContextObj context;CGLCreateContext(format,NULL,&context);CGLSetCurrentContext(context);
 NSString *directory=[NSString stringWithUTF8String:argv[1]];GLuint program=glCreateProgram();glAttachShader(program,shader(directory,@"G-Force Colorizer.vertex.glsl",GL_VERTEX_SHADER));glAttachShader(program,shader(directory,@"G-Force Colorizer.pixel.glsl",GL_FRAGMENT_SHADER));glLinkProgram(program);GLint ok;glGetProgramiv(program,GL_LINK_STATUS,&ok);if(!ok)return 4;glUseProgram(program);
 GLfloat identity[]={1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1},positions[]={-1,-1,1,-1,1,1,-1,1},uv[]={0,0,1,0,1,1,0,1};
 glUniformMatrix4fv(glGetUniformLocation(program,"gMatrixWorldProj"),1,GL_FALSE,identity);glUniform1i(glGetUniformLocation(program,"gTex0"),0);glUniform1i(glGetUniformLocation(program,"gTex1"),1);
 GLuint pos=glGetAttribLocation(program,"inPos"),tex=glGetAttribLocation(program,"inTexCords");glEnableVertexAttribArray(pos);glVertexAttribPointer(pos,2,GL_FLOAT,GL_FALSE,0,positions);glEnableVertexAttribArray(tex);glVertexAttribPointer(tex,2,GL_FLOAT,GL_FALSE,0,uv);
 GLuint textures[3],framebuffer;glGenTextures(3,textures);glBindTexture(GL_TEXTURE_2D,textures[2]);glTexImage2D(GL_TEXTURE_2D,0,GL_RGBA8,257,9,0,GL_RGBA,GL_UNSIGNED_BYTE,NULL);glGenFramebuffersEXT(1,&framebuffer);glBindFramebufferEXT(GL_FRAMEBUFFER_EXT,framebuffer);glFramebufferTexture2DEXT(GL_FRAMEBUFFER_EXT,GL_COLOR_ATTACHMENT0_EXT,GL_TEXTURE_2D,textures[2],0);glViewport(0,0,257,9);glDisable(GL_DITHER);glDisable(GL_BLEND);glPixelStorei(GL_UNPACK_ALIGNMENT,1);
 uint8_t intensity[256*3],palette[256*2*4],output[257*9*4];for(int i=0;i<256*3;i++)intensity[i]=(i*37+i/256*19)&255;for(int i=0;i<256*2;i++){palette[i*4]=(i*13)&255;palette[i*4+1]=(i*53+7)&255;palette[i*4+2]=(i*97+31)&255;palette[i*4+3]=(i*3+127)&255;}
 FILE*out=fopen(argv[2],"wb");for(int variant=0;variant<4;variant++){
  for(int unit=0;unit<2;unit++){glActiveTexture(GL_TEXTURE0+unit);glBindTexture(GL_TEXTURE_2D,textures[unit]);glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MIN_FILTER,variant&(1<<unit)?GL_LINEAR:GL_NEAREST);glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MAG_FILTER,variant&(1<<unit)?GL_LINEAR:GL_NEAREST);glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_WRAP_S,GL_CLAMP_TO_EDGE);glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_WRAP_T,GL_CLAMP_TO_EDGE);if(unit)glTexImage2D(GL_TEXTURE_2D,0,GL_RGBA8,256,2,0,GL_BGRA,GL_UNSIGNED_INT_8_8_8_8_REV,palette);else glTexImage2D(GL_TEXTURE_2D,0,GL_LUMINANCE8,256,3,0,GL_LUMINANCE,GL_UNSIGNED_BYTE,intensity);}
  glDrawArrays(GL_TRIANGLE_FAN,0,4);glReadPixels(0,0,257,9,GL_RGBA,GL_UNSIGNED_BYTE,output);if(glGetError())return 5;fwrite(output,1,sizeof output,out);
 }fclose(out);CGLSetCurrentContext(NULL);CGLDestroyContext(context);CGLDestroyPixelFormat(format);return 0;
}}
