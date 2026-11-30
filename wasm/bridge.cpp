#include <emscripten.h>
#include <vector>
#include <string>
#include <sstream>
#include <random>
#include <algorithm>
#include "G-Force_Proj.h"
#include "G-Force.h"
#include "EgOSUtils.h"
#include "RectUtils.h"

static std::mt19937 randomGenerator;
namespace LV { uint32_t rand() { return randomGenerator(); } }

class BrowserGForce : public GForce {
public:
  BrowserGForce() : GForce() {
    // The Unix host capped rendering at 360 lines for contemporary hardware.
    // Canvas owns the requested resolution; retain the original pixel renderer.
    mMaxSize.h = 4096; mMaxSize.v = 4096;
    mCurFrameRate = 0;
  }
  std::string info() {
    auto quote = [](const char* value) {
      std::string result = "\"";
      for (; *value; ++value) {
        if (*value == '\\' || *value == '"') result += '\\';
        if ((unsigned char)*value >= 32) result += *value;
      }
      return result + "\"";
    };
    std::ostringstream s;
    s << "{\"waveShape\":" << quote(mWaveShapeName.getCStr())
      << ",\"colorMap\":" << quote(mColorMapName.getCStr())
      << ",\"deltaField\":" << quote(mField->GetName())
      << ",\"waveShapes\":" << mWaveShapes.Count()
      << ",\"colorMaps\":" << mColorMaps.Count()
      << ",\"deltaFields\":" << mDeltaFields.Count()
      << ",\"particles\":" << mParticles.Count()
      << ",\"waveShapeSlideshow\":" << (mShapeSlideShow ? "true" : "false")
      << ",\"colorMapSlideshow\":" << (mColorSlideShow ? "true" : "false")
      << ",\"deltaFieldSlideshow\":" << (mFieldSlideShow ? "true" : "false")
      << ",\"frozen\":" << (!mShapeSlideShow && !mColorSlideShow && !mFieldSlideShow ? "true" : "false")
      << ",\"fps\":" << mCurFrameRate / 10.0 << "}";
    return s.str();
  }
  void flushPrefs() { SavePrefs(); }
  int preset(int slot, bool save) {
    if (slot < 0 || slot > 9) return 0;
    // Directly use the original preset storage, avoiding keyboard-layout
    // differences in shifted digits (and the old duplicate '*' key binding).
    const long key = 0x53455430 + slot;
    if (save) { StoreConfigState(key); return 1; }
    return RestoreConfigState(key);
  }
  const char* configName(int kind, int index) {
    FileSpecList* list = kind == 0 ? &mWaveShapes : kind == 1 ? &mDeltaFields : kind == 2 ? &mColorMaps : nullptr;
    if (!list || index < 0 || index >= list->Count()) return "";
    return list->FetchSpecName(index + 1)->getCStr();
  }
  int select(int kind, int index) {
    if (!*configName(kind, index)) return 0;
    if (kind == 0) { loadWaveShape(index + 1, false); mShapeSlideShow = false; }
    if (kind == 1) { loadDeltaField(index + 1); mFieldSlideShow = false; }
    if (kind == 2) { loadColorMap(index + 1, false); mColorSlideShow = false; }
    return 1;
  }
};
static BrowserGForce* engine = nullptr;
static std::vector<unsigned char> indexed, rgba;
static float pcm[512] = {}, fft[256] = {};
static int width, height;
static std::string info;
extern "C" {
EMSCRIPTEN_KEEPALIVE void gf_resize(int w, int h) {
  if (!engine) return;
  width = std::clamp(w, 32, 4096); height = std::clamp(h, 32, 4096);
  // Original raster loops expect a width divisible by four.
  width -= width % 4;
  indexed.assign(width * height, 0); rgba.assign(width * height * 4, 0);
  Rect rect; SetRect(&rect, 0, 0, width, height);
  engine->SetWinPort(nullptr, &rect);
  engine->SetOutVideoBuffer(indexed.data());
}
EMSCRIPTEN_KEEPALIVE int gf_init(int w, int h, unsigned int seed) {
  if (engine) delete engine;
  randomGenerator.seed(seed);
  EgOSUtils::Initialize(nullptr);
  ScreenDevice::sMinDepth = 8;
  engine = new BrowserGForce();
  gf_resize(w, h); engine->StoreWinRect();
  return 1;
}
EMSCRIPTEN_KEEPALIVE float* gf_pcm() { return pcm; }
EMSCRIPTEN_KEEPALIVE float* gf_fft() { return fft; }
EMSCRIPTEN_KEEPALIVE unsigned char* gf_render() {
  if (!engine) return nullptr;
  // Web Audio PCM is [-1,1]. The Unix host used int16-scaled samples and
  // multiplied by .000043, giving this equivalent scale without a copy.
  engine->RecordSample(EgOSUtils::CurTimeMS(), pcm, 32768.f * .000043f, 200, fft, 1.f, 256);
  PixPalEntry* palette = engine->GetPalette();
  for (size_t i=0; i<indexed.size(); ++i) {
    const auto& c=palette[indexed[i]];
    rgba[i*4]=c.red; rgba[i*4+1]=c.green; rgba[i*4+2]=c.blue; rgba[i*4+3]=255;
  }
  return rgba.data();
}
EMSCRIPTEN_KEEPALIVE int gf_key(int code) { return engine ? engine->HandleKey(code) : 0; }
EMSCRIPTEN_KEEPALIVE const char* gf_info() { info=engine ? engine->info() : "{}"; return info.c_str(); }
EMSCRIPTEN_KEEPALIVE void gf_flush_prefs() { if (engine) engine->flushPrefs(); }
EMSCRIPTEN_KEEPALIVE int gf_preset(int slot, int save) { return engine ? engine->preset(slot, save != 0) : 0; }
EMSCRIPTEN_KEEPALIVE int gf_select(int kind, int index) { return engine ? engine->select(kind, index) : 0; }
EMSCRIPTEN_KEEPALIVE const char* gf_config_name(int kind, int index) { return engine ? engine->configName(kind, index) : ""; }
EMSCRIPTEN_KEEPALIVE void gf_shutdown() { delete engine; engine=nullptr; EgOSUtils::Shutdown(); }
}
