/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef frontend_nml_h__
#define frontend_nml_h__

#include <ape_netlib.h>

#include <rapidxml.hpp>

#include "Frontend/Assets.h"
#include "Binding/JSStream.h"
#include "Binding/NidiumJS.h"
#include <string>
#include <vector>
#include <utility>

#define XML_VP_MAX_WIDTH 8000
#define XML_VP_MAX_HEIGHT 8000
#define XML_VP_DEFAULT_WIDTH 980
#define XML_VP_DEFAULT_HEIGHT 700

namespace Nidium {
namespace Frontend {

class NML;

typedef void (*NMLLoadedCallback)(void *arg);

typedef struct _NMLTag
{
    const char *id;
    const char *tag;

    struct
    {
        const unsigned char *data;
        size_t len;
        bool isBinary;
    } content;
} NMLTag;

class NML : public Core::Messages
{
public:
    explicit NML(_ape_global *net);
    ~NML();

    typedef enum {
        NIDIUM_XML_OK,
        NIDIUM_XML_ERR_VIEWPORT_SIZE,
        NIDIUM_XML_ERR_IDENTIFIER_TOOLONG,
        NIDIUM_XML_ERR_META_MISSING,
        NIDIUM_XML_ERR_META_MULTIPLE
    } nidium_xml_ret_t;

    typedef nidium_xml_ret_t (NML::*tag_callback)(rapidxml::xml_node<> &node);

    void onMessage(const Core::SharedMessages::Message &msg);
    void loadFile(const char *filename, NMLLoadedCallback cb, void *arg);

    void loadDefaultItems();
    nidium_xml_ret_t loadAssets(rapidxml::xml_node<> &node);
    nidium_xml_ret_t loadMeta(rapidxml::xml_node<> &node);
    nidium_xml_ret_t parseNode(rapidxml::xml_node<> &node);

    void onAssetsItemReady(Assets::Item *item);
    void onAssetsBlockReady(Assets *asset);
    void onGetContent(const char *data, size_t len);

    const char *getMetaTitle() const
    {
        return m_Meta.title;
    }
    const char *getIdentifier() const
    {
        return m_Meta.identifier;
    }
    int getMetaWidth() const
    {
        return m_Meta.size.width;
    }
    int getMetaHeight() const
    {
        return m_Meta.size.height;
    }
    bool getMetaResizable() const
    {
        return m_Meta.resizable;
    }
    /* <titlebar>custom</titlebar> : the application draws the title bar */
    bool getMetaCustomTitleBar() const
    {
        return m_Meta.customTitleBar;
    }
    /* <radius>10</radius> : rounded corners of the window, -1 if not given */
    /*
        <titlebar> : "system" (the default), "custom" (the application draws
        its title bar) or "nidium" (the framework adds its own, see preload.js)
    */
    const char *getMetaTitleBarStyle() const
    {
        return m_Meta.titleBarStyle;
    }
    int getMetaCornerRadius() const
    {
        return m_Meta.cornerRadius;
    }
    /* <backdrop>acrylic</backdrop> (or "mica") : what is behind the transparent pixels */
    const char *getMetaBackdrop() const
    {
        return m_Meta.backdrop[0] ? m_Meta.backdrop : nullptr;
    }

    rapidxml::xml_node<> *getLST() const
    {
        return m_LST;
    }

    JSObject *getJSObjectLST() const
    {
        return m_JSObjectLST;
    }

    JSObject *buildLST(rapidxml::xml_node<> &node);

    void setNJS(Binding::NidiumJS *js);

    /*
        str must be null-terminated.
        str is going to be modified
    */
    /*
        Null when |str| isn't valid NML : |errorLine| and |error| (if given)
        get where and why
    */
    static JSObject *BuildLST(JSContext *cx, char *str,
                              int *errorLine = nullptr,
                              std::string *error = nullptr);

private:
    static JSObject *BuildLSTFromNode(JSContext *cx,
                                      rapidxml::xml_node<> &node);

    bool loadData(char *data, size_t len, rapidxml::xml_document<> &doc);
    ape_global *m_Net;
    IO::Stream *m_Stream;
    Assets *m_Assets = nullptr;

    /* Define callbacks for tags in <application> */
    struct _nml_tags
    {
        const char *str;
        tag_callback cb; // Call : (this->*cb)()
        bool unique;
    } m_NmlTags[3] = { { "assets", &NML::loadAssets, false },
                       { "meta", &NML::loadMeta, true },
                       { NULL, &NML::parseNode, false} };

    Binding::NidiumJS *m_Njs;

    struct
    {
        char *identifier;
        char *title;
        bool loaded;
        bool resizable;
        bool customTitleBar;
        /* "system", "custom" or "nidium" (<titlebar>) */
        const char *titleBarStyle;
        int cornerRadius;
        char backdrop[16];
        struct
        {
            int width;
            int height;
        } size;
    } m_Meta;

    NMLLoadedCallback m_Loaded;
    void *m_LoadedArg;

    rapidxml::xml_node<> *m_LST = nullptr;
    JS::Heap<JSObject *> m_JSObjectLST;

    std::vector<std::pair<std::string, std::string>> m_AppAttr;

    bool m_DefaultItemsLoaded;
};

} // namespace Frontend
} // namespace Nidium

#endif
