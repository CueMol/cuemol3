// -*-Mode: C++;-*-
//
//  Abstract display context interface
//
//  $Id: DisplayContext.hpp,v 1.25 2011/01/09 15:12:22 rishitani Exp $

#pragma once

#include "gfx.hpp"

#include <cstddef>
#include <functional>
#include <limits>
#include <vector>

#include <qlib/Vector4D.hpp>
#include <qlib/Matrix4D.hpp>
#include <qlib/LQuat.hpp>
#include "AbstractColor.hpp"
#include "ClipPlane.hpp"

using qlib::LQuat;
using qlib::Matrix4D;
using qlib::Vector4D;

namespace qsys {
class View;
}

namespace gfx {

struct ShaderDesc;

class Mesh;
class AbstDrawElem;
class AbstDrawAttrs;
class DrawElem;
class AbstractColor;
class PixelBuffer;
class PixRep;
class VBORep;
class ShaderObject;
class PixGpuPrim;

class BufTexRep;
class RenderTarget;
class DataTexture;
class FloatDataTexture;

class GFX_API DisplayContext : public qlib::LObject
{
private:
    LString m_defMatName;
    LString m_styleNames;

    /// Default alpha value
    double m_defAlpha;

    /// Default line width
    double m_lineWidth;

    /// Line stipple
    quint16 m_lineStipple;

    /// lighting
    bool m_bLighting;

    /// Pixel scaling factor
    double m_dPixSclFac;

    /// Edge line type (defined in gfx::DisplayContext)
    int m_nEdgeLineType;

    /// Edge line width
    double m_dEdgeLineWidth;

    /// Edge line color
    ColorPtr m_egLineCol;

    /// Current color
    ColorPtr m_color;

    /// Fog
    bool m_bFogEnabled;
    float m_fFogStart;
    float m_fFogEnd;
    float m_fLightAmbient = 0.4f;
    float m_fLightDiffuse = 0.8f;
    float m_fLightSpecular = 0.16f;
    bool m_bLightNoClamp = false;
    bool m_bOccluderPass = false;
    bool m_bEdgeSection = false;
    /// Clip planes of the renderer being drawn, as eye-space plane equations
    /// (xyz: unit normal into the kept side, w: offset); see setClipPlanes()
    std::vector<Vector4D> m_clipPlanes;
    /// How the draws use m_clipPlanes (CPM_*)
    int m_nClipPlaneMode = 0;
    float m_lightDir[3] = {1.0f, 1.0f, 1.5f};
    float m_fLightShininess = 32.0f;
    // metalness, toon, Fresnel rim, toonPov (setLightMaterialExtra)
    float m_matExtra[4] = {0.0f, 0.0f, 0.0f, 0.0f};
    ColorPtr m_fogColor;

    /// Screen-space ambient occlusion (GTAO)
    bool m_bAOEnabled;

    /// Proj mat
    Matrix4D m_projMat;

    /// Viewport (x,y,w,h)
    Vector4D m_viewport;

    /// Model-view matrix stack
    std::deque<qlib::Matrix4D> m_matstack;

    /// Target view
    qsys::View *m_pTargView;

    /// UID of the target view
    qlib::uid_t m_nViewID;

    /// UID of the target scene
    qlib::uid_t m_nSceneID;

    /// Name stack (GL selection style; back() is the top). The top entry is
    /// the hit name attached to geometry recorded or drawn from now on;
    /// -1 means "no name" (not pickable).
    std::vector<int> m_nameStack;

    /// Renderer uid table of the current pick pass, in startHit() order.
    std::vector<qlib::uid_t> m_hitRendTab;

    /// 1-based index (into m_hitRendTab) of the renderer under startHit();
    /// 0 outside startHit/endHit.
    quint32 m_nHitRendIdx;

    /// Pick pass mode (PICK_OFF / PICK_DRAW).
    int m_nPickMode;

    /// Pick texels per backing pixel while in PICK_DRAW (line width scale).
    double m_dPickScale;

protected:
    /// Polygon rendering mode (POLY_FILL/POLY_LINE/...)
    int m_nPolygonMode;

public:
    /// Polygon rendering mode
    enum {
        POLY_POINT,
        POLY_LINE,
        POLY_FILL,
        // filled face without ridge lines
        POLY_FILL_NORGLN,
        POLY_FILL_XX,
    };

    /// Edge line types
    enum {
        ELT_NONE,
        ELT_EDGES,
        ELT_SILHOUETTE,
    };

    /// Vertex attribute types (used as hint for edge rendering)
    enum {
        DVA_NONE,
        DVA_NOEDGE,
    };

public:
    DisplayContext();
    ~DisplayContext() override;

    virtual bool setCurrent() = 0;
    virtual bool isCurrent() const = 0;

    ////////////////

    //
    // Target scene and view
    //
    virtual void setTargetView(qsys::View *);
    virtual qsys::View *getTargetView() const;

    inline qlib::uid_t getViewID() const
    {
        return m_nViewID;
    }
    inline void setViewID(qlib::uid_t uid)
    {
        m_nViewID = uid;
    }
    inline qlib::uid_t getSceneID() const
    {
        return m_nSceneID;
    }
    inline void setSceneID(qlib::uid_t uid)
    {
        m_nSceneID = uid;
    }

    /// Returns whether the rendering target of this context is a file or not.
    virtual bool isFile() const = 0;

    /// Returns whether this context can render pixmap or not.
    virtual bool isRenderPixmap() const;

    /// Returns whether this context support VA/VBO (DrawElem()) method
    virtual bool isDrawElemSupported() const;

    ////////////////

    /// Set current vertex vector by Vector4D
    virtual void vertex(const Vector4D &vec) = 0;

    /// Set current normal vector by Vector4D
    virtual void normal(const Vector4D &vec) = 0;

    /// Set current color
    virtual void color(const ColorPtr &c);

    /// Get curent color
    ColorPtr getColor() const
    {
        return m_color;
    }

    /// Set current vertex attribute
    virtual void attribute(int n);

    ////////////////

    virtual void setMaterial(const LString &name);
    virtual void setAlpha(double a);
    virtual void setStyleNames(const LString &names);

    /// Set edge (silhouette) line props
    virtual int getEdgeLineType() const;
    virtual void setEdgeLineType(int n);

    /// Get the current polygon rendering mode (POLY_FILL/POLY_LINE/...)
    int getPolygonMode() const
    {
        return m_nPolygonMode;
    }

    virtual double getEdgeLineWidth() const;
    virtual void setEdgeLineWidth(double w);

    virtual ColorPtr getEdgeLineColor() const;
    virtual void setEdgeLineColor(const ColorPtr &c);

    /// Edge group of the renderer about to be displayed (umbreon
    /// rendering): `name` is the renderer's egroup property; empty means
    /// "group by the edge settings themselves". The base implementation
    /// ignores it.
    virtual void setEdgeGroup(const LString &name);

    // Fog
    virtual void enableFog(bool b);
    bool isFogEnabled() const
    {
        return m_bFogEnabled;
    }
    virtual void setFogStart(float val);
    float getFogStart() const
    {
        return m_fFogStart;
    }
    virtual void setFogEnd(float val);
    float getFogEnd() const
    {
        return m_fFogEnd;
    }
    virtual void setFogColor(const ColorPtr &val);
    ColorPtr getFogColor() const
    {
        return m_fogColor;
    }

    // Light intensities passed to the lit shaders (FogBlock UBO). ambient =
    // ambient total, specular = specular x material. Defaults reproduce the
    // former constants of lighting_inc.glsl. lightNoClamp: the lit colour is
    // not clamped to [0,1] (HDR scene target; the composite clamps).
    void setLightIntensities(float ambient, float diffuse, float specular)
    {
        m_fLightAmbient = ambient;
        m_fLightDiffuse = diffuse;
        m_fLightSpecular = specular;
    }
    float getLightAmbient() const { return m_fLightAmbient; }
    float getLightDiffuse() const { return m_fLightDiffuse; }
    float getLightSpecular() const { return m_fLightSpecular; }
    void setLightNoClamp(bool b) { m_bLightNoClamp = b; }
    /// Eye-space direction to the (single, directional) light, not normalized;
    /// getLightDir returns the specular exponent in d[3] (FogBlock layout).
    void setLightDir(float x, float y, float z)
    {
        m_lightDir[0] = x;
        m_lightDir[1] = y;
        m_lightDir[2] = z;
    }
    void getLightDir(float d[4]) const
    {
        d[0] = m_lightDir[0];
        d[1] = m_lightDir[1];
        d[2] = m_lightDir[2];
        d[3] = m_fLightShininess;
    }
    /// Specular (Blinn-Phong) exponent of the lit shaders.
    void setLightShininess(float s) { m_fLightShininess = s; }
    /// Material terms beyond the light intensities (FogBlock u_matExtra):
    /// metalness, toon (1 = flat tones, 0 = smooth), Fresnel rim strength,
    /// and toonPov (1 = the toon under POV-Ray's lights and gamma).
    void setLightMaterialExtra(float metallic, float toon, float fresnel, float toonPov)
    {
        m_matExtra[0] = metallic;
        m_matExtra[1] = toon;
        m_matExtra[2] = fresnel;
        m_matExtra[3] = toonPov;
    }
    void getLightMaterialExtra(float d[4]) const
    {
        for (int i = 0; i < 4; ++i) d[i] = m_matExtra[i];
    }
    bool isLightNoClamp() const { return m_bLightNoClamp; }

    /// Occluder-only pass (the Fast GI probe bake): the primitives without a
    /// normal (lines, labels, edge lines, unlit surfaces) discard their
    /// fragments, so they cast no AO (FogBlock, fog_inc.glsl u_occluderPass).
    void setOccluderPass(bool b) { m_bOccluderPass = b; }
    bool isOccluderPass() const { return m_bOccluderPass; }

    /// Number of clip planes the shaders take (u_ClipPlanes, matrices_inc.glsl)
    enum { MAX_CLIP_PLANES = 4 };

    /// Set the clip planes of the renderer drawn next. The planes are given
    /// in the current model coordinates and kept as eye-space equations, so
    /// this is called after the renderer's xformMat is multiplied and before
    /// its display(). Scene clears them (clearClipPlanes()) after each
    /// renderer; whatever is drawn while none is set is not cut.
    virtual void setClipPlanes(const std::vector<ClipPlane> &planes);
    void clearClipPlanes() { setClipPlanes(std::vector<ClipPlane>()); }

    /// How the shaders use the current planes. One display() of a renderer
    /// draws several passes with the same programs, and the cap passes
    /// (ClipCapPrim) need the planes differently from the body.
    enum {
      /// cut what lies on the cut side (the body, edges, pick)
      CPM_CUT = 0,
      /// count pass of the cap of plane 0: keep the fragments that lie
      /// behind the plane along the view ray of their pixel, whichever way
      /// the plane faces
      CPM_COUNT = 1,
      /// ignore the planes (the count pass of the slab cap, and painting the
      /// cap of a plane, which that plane must not cut)
      CPM_OFF = 2,
    };
    void setClipPlaneMode(int n) { m_nClipPlaneMode = n; }
    int getClipPlaneMode() const { return m_nClipPlaneMode; }

    /// Eye-space equations (dot(xyz, p) + w < 0 is cut) of the current planes
    const std::vector<Vector4D> &getClipPlanes() const { return m_clipPlanes; }

    /// True if the eye-space point is cut by one of the current planes
    bool isClipped(const Vector4D &ecpos) const
    {
        for (const Vector4D &pl : m_clipPlanes) {
            if (pl.x() * ecpos.x() + pl.y() * ecpos.y() + pl.z() * ecpos.z() + pl.w() < 0.0)
                return true;
        }
        return false;
    }

    /// True between startEdgeSection() and endEdgeSection(): the extra
    /// display() call Scene makes for the edge lines of a renderer, before
    /// the one that draws the renderer itself.
    bool isEdgeSection() const { return m_bEdgeSection; }

    // Screen-space ambient occlusion (GTAO)
    virtual void enableAO(bool b);
    bool isAOEnabled() const
    {
        return m_bAOEnabled;
    }

    LString getMaterial() const
    {
        return m_defMatName;
    }
    double getAlpha() const
    {
        return m_defAlpha;
    }
    LString getStyleNames() const
    {
        return m_styleNames;
    }

    ////////////////
    // Model-view matrix

    virtual void pushMatrix();
    virtual void popMatrix();
    virtual void multMatrix(const Matrix4D &mat);
    virtual void loadMatrix(const Matrix4D &mat);

    void rotate(const LQuat &q)
    {
        multMatrix(q.toRotMatrix());
    }
    void scale(const Vector4D &v)
    {
        multMatrix(Matrix4D::makeScaleMat(v));
    }
    void translate(const Vector4D &v)
    {
        multMatrix(Matrix4D::makeTransMat(v));
    }
    void loadIdent()
    {
        loadMatrix(Matrix4D());
    }

    void clearMatStack()
    {
        m_matstack.clear();
        m_matstack.push_front(Matrix4D());
    }

    const Matrix4D &getModelViewMat() const
    {
        if (m_matstack.empty()) {
            MB_THROW(qlib::RuntimeException,
                     "DisplayContext::getModelViewMat(): matrix stack underflow");
            // return Matrix4D();
        } else {
            return m_matstack.front();
        }
    }

    void xform_vec(Vector4D &v) const
    {
        const Matrix4D &mtop = getModelViewMat();
        v.w() = 1.0;
        mtop.xform4D(v);
    }

    void xform_norm(Vector4D &v) const
    {
        const Matrix4D &mtop = getModelViewMat();
        v.w() = 0.0;
        mtop.xform4D(v);
    }

    // Projection matrix
    virtual void setProjMat(const Matrix4D &mat);

    Matrix4D getProjMat() const
    {
        return m_projMat;
    }

    // Viewport (in device pixel unit)
    virtual void setViewport(const Vector4D &vp);

    Vector4D getViewport() const
    {
        return m_viewport;
    }

    virtual void enableDepthTest(bool) {}

    /// Enable or disable the depth test itself (GL_DEPTH_TEST). Distinct from
    /// enableDepthTest(), which toggles only the depth write mask in the
    /// OpenGL backend. Used by fullscreen post-processing passes (AO composite)
    /// that must not be depth-rejected. Default is a no-op.
    virtual void setDepthTestEnabled(bool) {}

    virtual void setCullFace(bool f = true) {}
    virtual void setInvertColorBlend(bool bInv) {}

    /// Enable or disable color blending (GL_BLEND). Blending is enabled globally
    /// for the scene color pass, but data-only fullscreen passes that write
    /// non-premultiplied values (e.g. SMAA edges/weights, whose alpha carries
    /// data or is 0) must run with blending off or their output is discarded.
    /// Default is a no-op.
    virtual void setBlendEnabled(bool) {}

    /// Select the blend function: additive (GL_ONE, GL_ONE) when add is true,
    /// otherwise the default over-blend (GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA).
    /// Used by temporal-jitter accumulation. Caller must restore the default
    /// before normal (UI/overlay) drawing. Default is a no-op.
    virtual void setBlendModeAdd(bool) {}
    /// Veil composite blend (true): colour SRC_ALPHA / ONE_MINUS_SRC_ALPHA,
    /// alpha ONE / ONE_MINUS_SRC_ALPHA, so the source alpha (the veil
    /// coverage 1 - T) weighs the colour and adds to the coverage of the
    /// background. false restores the default over-blend.
    virtual void setBlendModeVeil(bool) {}

    /// Passes of the slab cap of a surface (ClipCapPrim)
    enum {
      /// normal drawing
      CAP_NONE = 0,
      /// clear the stencil, then draw into it only (no colour, no depth,
      /// no depth test, no culling), inverting one bit per fragment
      CAP_COUNT = 1,
      /// normal colour / depth drawing, where the stencil is not 0
      CAP_PAINT = 2,
      /// as CAP_COUNT, but counting the winding: a front face adds 1 and a
      /// back face subtracts 1 (wrapping), so overlapping closed parts with
      /// outward faces make one solid (their union)
      CAP_COUNT_WINDING = 3,
    };
    /// Set the GL state of a slab cap pass (CAP_*). Leaves face culling off
    /// after CAP_COUNT.
    virtual void setClipCapPass(int) {}
    /// This context implements setClipCapPass() (it draws into targets with
    /// a stencil buffer). Without it the cap passes must not run: the count
    /// pass would draw the surface in colour and the paint pass would cover
    /// the screen.
    virtual bool hasClipCapPass() const { return false; }

    /// Raw colour codes (AbstractColor::getCode()) at the points of a cap
    /// grid, given in the current model coordinates (setClipCapGrid()).
    typedef std::function<void (const std::vector<Vector4D> &pts,
                                std::vector<quint32> &codes)> ClipCapColorFn;

    /// A file context that draws the slab cap itself (the umbreon ray
    /// tracer): instead of the cap passes, a renderer hands over the closed
    /// solid of its section and the cap colour with the calls below.
    virtual bool hasClipCapSolid() const { return false; }
    /// This file context also caps the cut of the clip plane of the renderer
    /// being displayed (setClipPlanes()): true while that renderer has one.
    virtual bool hasClipPlaneCap() const { return false; }
    /// Which caps the following cap calls of the section describe: the slab
    /// cap, the cap of the renderer's clip plane, or both. The solid is given
    /// once (drawClipCapSolid() / setClipCapSection()) whatever the targets,
    /// and the paint calls apply to each target. Without this call a section
    /// describes its slab cap. See ClipCapPrim::exportTargets().
    virtual void setClipCapTargets(bool /*bSlab*/, bool /*bPlane*/) {}
    /// The closed solid of the current section whose cut by the near clip
    /// plane is capped: triangles (3 indices per face into verts), in the
    /// current model coordinates. Not drawn itself. May be called more than
    /// once per section; the parts make one solid.
    virtual void drawClipCapSolid(const std::vector<Vector4D> &,
                                  const std::vector<int> &) {}
    /// Paint the cap of the current section one colour (raw colour code) ...
    virtual void setClipCapColor(quint32) {}
    /// ... or like the surface: the colours at the points of a grid on the
    /// cut, spacing in angstrom (coarser where the image shows less). Call
    /// after drawClipCapSolid(), which bounds the grid.
    virtual void setClipCapGrid(double, const ClipCapColorFn &) {}
    /// The spheres and cylinders of the current section cap their own
    /// sections (the cut of an atom or a bond is known in closed form, so no
    /// solid is handed over): in their own colours, or all in one colour (raw
    /// colour code) when bSolid
    virtual void setClipCapPrims(bool /*bSolid*/, quint32) {}
    /// The cap of the current section's solid lies behind the caps of its
    /// spheres and cylinders (the ring plates of ballstick, whose edges the
    /// atoms and bonds cover); by default it lies in front of them
    virtual void setClipCapMeshBehind() {}
    /// The triangles the current section draws are its cap solid, painted in
    /// one colour (raw colour code) and counted by their winding: closed
    /// parts with outward faces, which may overlap (the tube-like renderers)
    virtual void setClipCapSection(quint32) {}

    ////////////////
    // Geometry construction

    /// Set current vertex vector by x,y,z (calls vector version)
    virtual void vertex(double x, double y, double z);

    /// Set current normal vector by x,y,z (calls vector version)
    virtual void normal(double x, double y, double z);

    /// Set solid color
    virtual void color(double r, double g, double b);
    virtual void color(double r, double g, double b, double a);

    ////////////////

    virtual void setLineWidth(double lw);
    double getLineWidth() const
    {
        return m_lineWidth;
    }

    virtual void setLineStipple(unsigned short pattern);
    unsigned short getLineStipple() const
    {
        return m_lineStipple;
    }

    virtual void setLighting(bool f = true);
    bool isLighting() const
    {
        return m_bLighting;
    }

    virtual void setPointSize(double size);

    ////////////////
    // metadata operations

    virtual void startHit(qlib::uid_t rend_uid);
    virtual void endHit();

    virtual void loadName(int nameid);
    virtual void pushName(int nameid);
    virtual void popName();
    virtual void drawPointHit(int nid, const Vector4D &pos);

    /// Top of the name stack (-1 = no name).
    int getCurrentName() const
    {
        return m_nameStack.back();
    }
    /// Name just below the top (-1 when the stack has a single entry).
    int getOuterName() const
    {
        const size_t n = m_nameStack.size();
        return (n >= 2) ? m_nameStack[n - 2] : -1;
    }
    /// Reset the name stack to its initial single (-1) entry.
    void resetNames();

    ////////////////
    // GPU ID-buffer pick pass state

    enum {
        PICK_OFF = 0,
        PICK_DRAW = 1,
    };

    void setPickMode(int n)
    {
        m_nPickMode = n;
    }
    int getPickMode() const
    {
        return m_nPickMode;
    }
    /// True while the scene is drawn into the integer pick target.
    bool isPickDraw() const
    {
        return m_nPickMode == PICK_DRAW;
    }

    void setPickScale(double d)
    {
        m_dPickScale = d;
    }
    double getPickScale() const
    {
        return m_dPickScale;
    }

    /// Clear the renderer table filled by startHit().
    void resetHitRendTable();
    const std::vector<qlib::uid_t> &getHitRendTable() const
    {
        return m_hitRendTab;
    }
    /// 1-based renderer index of the current startHit() scope (0 = none).
    quint32 getHitRendIndex() const
    {
        return m_nHitRendIdx;
    }

    virtual void startRender();
    virtual void endRender();
    virtual void startSection(const LString &section_name);
    virtual void endSection();

    virtual void startEdgeSection();
    virtual void endEdgeSection();

    /// Release GPU-side resources owned by this context.
    /// Must be called before the OpenGL context is destroyed (i.e., from View::unloading()).
    virtual void cleanup();

    ////////////////
    // image/text drawing (default: do nothing)

    virtual void drawString(const Vector4D &pos, const qlib::LString &str);
    virtual void drawPixels(const Vector4D &pos, const PixelBuffer &data,
                            const ColorPtr &col);

    /// RGBA image (white, with the alpha of src) of an 8 bit alpha mask
    static void expandAlphaToRGBA(const PixelBuffer &src, PixelBuffer &dst);

    // get logical to device pixel scaling factor
    // default returns 1.0 (no scaling)
    void setPixSclFac(double f)
    {
        m_dPixSclFac = f;
    }
    inline double getPixSclFac() const
    {
        return m_dPixSclFac;
    }

    ////////////////
    // line and triangle primitives

    virtual void setPolygonMode(int id) = 0;
    virtual void startPoints() = 0;
    virtual void startPolygon() = 0;
    virtual void startLines() = 0;
    virtual void startLineStrip() = 0;
    virtual void startTriangles() = 0;
    virtual void startTriangleStrip() = 0;
    virtual void startTriangleFan() = 0;
    virtual void startQuadStrip() = 0;
    virtual void startQuads() = 0;
    virtual void end() = 0;

    ///////////////////////////////
    // higher-order objects

    /// Display unit sphere
    virtual void sphere();

    /// Display sphere with radius of r at position vec
    virtual void sphere(double r, const Vector4D &vec);

    /// Display cylinder (capping is dependent on the implementation)
    virtual void cylinder(double r, const Vector4D &pos1, const Vector4D &pos2);

    /// Display cylinder (capping is always created)
    virtual void cylinderCap(double r, const Vector4D &pos1, const Vector4D &pos2);

    virtual void cone(double r1, double r2, const Vector4D &pos1, const Vector4D &pos2,
                      bool bCap);

    virtual void setDetail(int n);
    virtual int getDetail() const;

    // texture (default: not supported)
    // virtual void useTexture(const LTexture &) {}
    // virtual void unuseTexture() {}
    // virtual void texCoord(double u, double v) {}
    // virtual LTexture createTexture() { return LTexture(); }

    /// Mesh drawing
    virtual void drawMesh(const Mesh &);

    /// Drawing element support (vertex array version)
    virtual void drawElem(const AbstDrawElem &);

    ///////////////////////////////
    // Display List support

    /// Create new display list.
    /// returns NULL if display list is not supported.
    virtual DisplayContext *createDisplayList();

    virtual bool canCreateDL() const;

    /// Call display list.
    /// "pdl" should be a display list supported by this context.
    virtual void callDisplayList(DisplayContext *pdl);

    virtual bool isCompatibleDL(DisplayContext *pdl) const;

    virtual bool isDisplayList() const;

    virtual bool recordStart();
    virtual void recordEnd();

    ////////////////////////////////////////////////////
    // convenience methods

    inline void drawAster(const Vector4D &pos, double rad)
    {
        const Vector4D xdel(rad, 0, 0);
        const Vector4D ydel(0, rad, 0);
        const Vector4D zdel(0, 0, rad);

        vertex(pos - xdel);
        vertex(pos + xdel);
        vertex(pos - ydel);
        vertex(pos + ydel);
        vertex(pos - zdel);
        vertex(pos + zdel);
    }

    void getDevRGBColor(const ColorPtr &pcol, float &r, float &g, float &b);
    void getDevRGBAColor(const ColorPtr &pcol, float &r, float &g, float &b, float &a);

    static Matrix4D makeOrthoProjMat(float left, float right, float bottom, float top,
                                     float slabnear, float slabfar);
    static Matrix4D makeOrthoProjMat(float vw, float fasp, float slabnear, float slabfar) {
        return makeOrthoProjMat(-vw*fasp, vw*fasp, -vw, vw, slabnear, slabfar);
    }

    static Matrix4D makePersProjMat(float width, float fasp, float near, float far,
                                    float distance);

    ////

    /// Clear the target buffer with the specified color.
    virtual void clearBuffer(const gfx::ColorPtr &pcol) {}

    ///////////////////////////////
    // Shader object support

    /// Load (or retrieve cached) shader object. Default returns nullptr.
    virtual ShaderObject *loadShaderObject(const LString &name, const LString &vert_path,
                                           const LString &frag_path);

    /// Load (or retrieve cached) the program a description names, with its
    /// samplers pointed at the slots the description gives them. A draw then
    /// only has to put its textures on those slots: it does not tell the
    /// program where to read, and nothing is set by sampler name per draw.
    /// Returns nullptr if the program cannot be loaded.
    ShaderObject *loadShaderObject(const ShaderDesc &desc);

    /// Create a new shader object (backend-specific compilation). Default returns nullptr.
    virtual ShaderObject *createShaderObject(const LString &name, const LString &vert_path,
                                             const LString &frag_path);

    /// Set front face winding order. Default is a no-op.
    virtual void setFrontFace(bool bCCW = true) {}

    ///////////////////////////////
    // Buffer texture support

    /// Create a backend-specific BufTexRep. Returns nullptr if not supported.
    virtual BufTexRep *createBufTexRep();

    /// Create a backend-specific VBORep for the given draw attributes.
    /// Returns nullptr if this context does not support drawElem.
    virtual VBORep *createVBORep(const AbstDrawAttrs &ada);

    /// Create a backend-specific PixRep for the given pixel buffer.
    /// Returns nullptr if this context does not support drawPixels.
    virtual PixRep *createPixRep(const PixelBuffer &pixbuf);

    ///////////////////////////////
    // Off-screen render target (FBO) support

    /// Create a backend-specific off-screen render target of the given size
    /// and attachment flags (see gfx::RTFlags). Returns nullptr if this
    /// context does not support off-screen rendering (default).
    virtual RenderTarget *createRenderTarget(int w, int h, int flags)
    {
        return nullptr;
    }

    /// Create a backend-specific immutable data texture from CPU bytes.
    /// ncomp: 1 = R8, 2 = RG8. linear selects LINEAR vs NEAREST filtering.
    /// Returns nullptr if unsupported (default).
    virtual DataTexture *createDataTexture(int w, int h, int ncomp, bool linear,
                                           const void *data)
    {
        return nullptr;
    }

    /// Create a data texture from a raw byte file (resolved like shader paths,
    /// e.g. "%%CONFDIR%%/data/textures/foo.dat"). The file must hold exactly
    /// w*h*ncomp bytes. Returns nullptr if unsupported or on read failure.
    virtual DataTexture *createDataTextureFromFile(const LString &path, int w, int h,
                                                   int ncomp, bool linear)
    {
        return nullptr;
    }

    /// Create a backend-specific mutable float data texture.
    /// Returns nullptr if not supported (caller must fall back).
    virtual FloatDataTexture *createFloatDataTexture();

    /// Make the given render target the current draw target. Passing nullptr
    /// restores the default framebuffer. Default is a no-op.
    virtual void bindRenderTarget(RenderTarget *prt) {}

    /// Restore the default framebuffer as the draw target. Default no-op.
    virtual void bindDefaultFramebuffer() {}

    ///////////////////////////////
    // Buffer allocation

    /// Allocate CPU-side storage for the given draw attributes.
    /// Pure memory allocation; does NOT read attribute layout.
    /// Default impl allocates owning C++ heap storage via
    /// allocOwnedData / allocOwnedIndData on the attrs object.
    /// Backend overrides (e.g. WebGL) may allocate V8-cage memory and
    /// attach it via setDataRef / setIndDataRef so renderer-side writes
    /// land directly in V8 ArrayBuffer backing storage (no memcpy).
    /// nind == 0 means no index buffer.
    virtual void allocBuffer(AbstDrawAttrs &ada, int nvert, int nind);

    /// The largest vertex or index buffer, in bytes, allocBuffer() can
    /// allocate in one piece. A renderer whose buffer would be larger does
    /// not draw instead of failing the allocation. Default: no limit.
    virtual size_t getMaxBufferBytes() const
    {
        return std::numeric_limits<size_t>::max();
    }

protected:
    PixGpuPrim *m_pPixGpuPrim = nullptr;
};

/// Encode a hit name (name stack entry) for the integer vertex attribute and
/// the pick target: -1 (no name) -> 0, n >= 0 -> n + 1.
inline quint32 encodeHitName(int name)
{
    return (name < 0) ? 0u : quint32(name) + 1u;
}

/// Inverse of encodeHitName (0 -> -1).
inline int decodeHitName(quint32 v)
{
    return (v == 0u) ? -1 : int(v - 1u);
}

}  // namespace gfx
