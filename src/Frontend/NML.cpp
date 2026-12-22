/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Frontend/NML.h"

#include <stdio.h>
#include <stdlib.h>
#include <stdbool.h>
#include <string.h>
#include <strings.h>
#include <unistd.h>

#include <algorithm>
#include <string>

#include "Core/Utils.h"
#include "Binding/JSUtils.h"
#include "Core/Utils.h"

#include "Interface/SystemInterface.h"
#include "Interface/UIInterface.h"
#include "Frontend/Context.h"

#include "Binding/JSWindow.h"
#include "Binding/JSDocument.h"
#include "Binding/JSModuleLoader.h"
#include "Binding/TypeScript.h"
#include "Binding/ThreadLocalContext.h"

using Nidium::Core::SharedMessages;
using Nidium::Core::Path;
using Nidium::IO::Stream;
using Nidium::Binding::NidiumJS;
using Nidium::Binding::JSUtils;
using Nidium::Binding::JSWindow;
using Nidium::Binding::JSDocument;
using Nidium::Binding::ClassMapper;
using Nidium::Binding::JSObjectBuilder;
using Nidium::Interface::SystemInterface;

namespace Nidium {
namespace Frontend {

// {{{ NML
static void NML_onAssetsItemRead(Assets::Item *item, void *arg);
static void NML_onAssetsReady(Assets *assets, void *arg);
/*@FIXME:: refractor the constructor, so that m_JSObjectLST get's
 * njs'javascript context*/
NML::NML(nl_global *net)
    : m_Net(net), m_Stream(NULL), m_Njs(NULL), m_Loaded(NULL),
      m_LoadedArg(NULL),
      m_DefaultItemsLoaded(false)
{
    m_Meta.title       = NULL;
    m_Meta.size.width  = 0;
    m_Meta.size.height = 0;
    m_Meta.identifier  = NULL;
    m_Meta.resizable   = false;

    memset(&m_Meta, 0, sizeof(m_Meta));
    m_Meta.cornerRadius   = -1;
    m_Meta.titleBarStyle  = "nidium";
    m_Meta.customTitleBar = true;

    m_Meta.buttons.x = -1;
    m_Meta.buttons.y = -1;
}

void NML::setNJS(NidiumJS *js)
{
    m_Njs = js;
    /*
    if (m_JSObjectLST.get()) {
        @FIXME: actually check that it is a context: even better: set the
    context here, and not in
    the constructor
        m_JSObjectLST.remove();
        m_JSObjectLST(js->getJSContext());
    }
    */
}

void NML::loadFile(const char *file, NMLLoadedCallback cb, void *arg)
{
    m_Loaded    = cb;
    m_LoadedArg = arg;

    Path path(file);

    nlogf("NML path : %s", path.path());

    m_Stream = Stream::Create(path);
    if (m_Stream == NULL) {
        Interface::__NidiumUI->applicationFailed("its file can't be opened");
        return;
    }
    m_Path = path.path();

    /*
        Set the global working directory at the NML location
    */
    Path::CD(path.dir());
    Path::Chroot(path.dir());

    m_Stream->setListener(this);
    m_Stream->getContent();
}

void NML::loadDefaultItems()
{
    if (m_DefaultItemsLoaded) {
        return;
    }

    m_DefaultItemsLoaded = true;

    Assets::Item *preload = new Assets::Item("embed://preload.js",
                                             Assets::Item::ITEM_SCRIPT, m_Net);
    preload->setTagName("__NidiumPreload__");
    /* A module: it imports the DOM (src/Embed/dom) */
    preload->m_IsModule = true;

    m_Assets->addToPendingList(preload);
}

bool callNMLCallback(NML *instance, NML::tag_callback cbk, rapidxml::xml_node<> *node)
{
    NML::nidium_xml_ret_t ret;

    if ((ret = (instance->*cbk)(*node)) != NML::NIDIUM_XML_OK) {
        printf("XML : Nidium error (%d)\n", ret);
        SystemInterface::GetInstance()->alert(
            "NML ERROR", SystemInterface::ALERT_CRITIC);
        return false;
    }

    return true;
}

/*
    The XML parser gives the text of a <script> as it's written, markup included
    (patch/rapidxml_nml2.patch: the code needs no escaping). A CDATA section around
    the code, which a standard document has, is then still there: its two marks
    become spaces, in place, so that the lines of the code stay where they are.
*/
static void BlankCDATA(char *text, size_t len)
{
    static const char kOpen[]  = "<![CDATA[";
    static const char kClose[] = "]]>";
    const size_t openLen       = sizeof(kOpen) - 1;
    const size_t closeLen      = sizeof(kClose) - 1;
    size_t start = 0, end = len;

    if (!text) {
        return;
    }

    while (start < len && isspace(static_cast<unsigned char>(text[start]))) {
        start++;
    }
    while (end > start && isspace(static_cast<unsigned char>(text[end - 1]))) {
        end--;
    }

    if (end - start < openLen + closeLen
        || strncmp(text + start, kOpen, openLen) != 0
        || strncmp(text + end - closeLen, kClose, closeLen) != 0) {
        return;
    }

    memset(text + start, ' ', openLen);
    memset(text + end - closeLen, ' ', closeLen);
}

/*
    The ends of lines of XML : a parser gives "\n" for "\r\n" and for a "\r"
    alone, whatever the file has (XML 1.0, 2.11). rapidxml doesn't : the text
    of an element of a file written on Windows then had "\r\n" (the value of
    a <textarea>, whose offsets were off by one per line). In place, as the
    parser works, and before it.
*/
static void NormalizeLineEnds(char *text)
{
    char *out = text ? strchr(text, '\r') : nullptr;

    if (!out) {
        return;
    }

    for (const char *in = out; *in; in++) {
        if (*in == '\r') {
            *out++ = '\n';

            if (in[1] == '\n') {
                in++;
            }
        } else {
            *out++ = *in;
        }
    }

    *out = '\0';
}

static int findLine(const char *str, const char *originalStr, const char *chr)
{
    int line = 1;
    int i = 0;
    int pos = chr - str;
    while(originalStr[i] && i < pos) {
        if (originalStr[i] == '\n') line++;
        i++;
    }

    return line;
}

bool NML::loadData(char *data, size_t len, rapidxml::xml_document<> &doc)
{
    using namespace rapidxml;

    if (len == 0 || data == NULL) {
        SystemInterface::GetInstance()->alert("NML error : empty file",
                                              SystemInterface::ALERT_CRITIC);
        return false;
    }

    NormalizeLineEnds(data);

    char *originalStr = strdup(data);
    Core::PtrAutoDelete<char *> _str(originalStr, free);
    try {
        doc.parse<0>(data);
    } catch (rapidxml::parse_error &err) {
        char cerr[2048];
        int line = findLine(data, originalStr, err.where<char>());
        sprintf(cerr, "NML parse error at line %d %s\n", line, err.what());
        //sprintf(cerr, "NML error : %s", err.what());
        SystemInterface::GetInstance()->alert(cerr,
                                              SystemInterface::ALERT_CRITIC);
        return false;
    }

    xml_node<> *node = doc.first_node("application");
    if (node == NULL) {
        SystemInterface::GetInstance()->alert("<application> node not found",
                                              SystemInterface::ALERT_CRITIC);
        return false;
    }

    for (xml_attribute<> *attr = node->first_attribute();
         attr != NULL; attr = attr->next_attribute()) {

        m_AppAttr.push_back({attr->name(), attr->value()});
    }

    for (xml_node<> *child = node->first_node(); child != NULL;
         child = child->next_sibling()) {
        bool processed = false;

        for (int i = 0; m_NmlTags[i].str; i++) {
            if (!strncasecmp(m_NmlTags[i].str, child->name(),
                             child->name_size())) {
                if (callNMLCallback(this, m_NmlTags[i].cb, child)) {
                    processed = true;
                    break;
                } else {
                    return false;
                }
            }
        }

        if (!processed && !callNMLCallback(this, m_NmlTags[2].cb, child)) {
            return false;
        }
    }

    if (!m_Meta.loaded) {
        SystemInterface::GetInstance()->alert(
            "<meta> tag is missing in the NML file",
            SystemInterface::ALERT_CRITIC);
        return false;
    }

    m_Assets->endListUpdate(m_Net);

    return true;
}

v8::Local<v8::Object> NML::BuildLST(v8::Isolate *cx, char *str, int *errorLine, std::string *error)
{
    using namespace rapidxml;

    NormalizeLineEnds(str);

    char *originalStr = strdup(str);

    Core::PtrAutoDelete<char *> _str(originalStr, free);

    rapidxml::xml_document<> doc;

    try {
        doc.parse<0>(str);
    } catch (rapidxml::parse_error &err) {
        int line = findLine(str, originalStr, err.where<char>());
        if (errorLine) {
            *errorLine = line;
        }
        if (error) {
            *error = err.what();
        } else {
            printf("NML parse error at line %d %s\n", line, err.what());
        }
        return {};
    }

    return BuildLSTFromNode(cx, doc);
}

v8::Local<v8::Object> NML::BuildLSTFromNode(v8::Isolate *cx, rapidxml::xml_node<> &node)
{
#define NODE_PROP(where, name, val)         \
    JSUtils::DefineProperty(cx, where, name, val, \
                      JSPROP_PERMANENT | JSPROP_READONLY | JSPROP_ENUMERATE)

#define NODE_STR(data, len)         \
    JSUtils::NewStringWithEncoding( \
        cx, static_cast<const char *>(data), len, "utf8")

    using namespace rapidxml;

    v8::Local<v8::Object> input = JSUtils::NewArray(cx, 0);

    uint32_t idx = 0;
    for (xml_node<> *child = node.first_node(); child != NULL;
         child = child->next_sibling()) {
        v8::Local<v8::Object> obj = JSUtils::NewObject(cx);
        bool skip = false;

        switch (child->type()) {
            case node_data:
            case node_cdata: {
                v8::Local<v8::String> typeStr = NODE_STR("textNode", 8);
                v8::Local<v8::String> childStr = NODE_STR(child->value(), child->value_size());
                NODE_PROP(obj, "type", typeStr);
                NODE_PROP(obj, "text", childStr);
            } break;
            case node_element: {
                v8::Local<v8::String> typeStr = NODE_STR(child->name(), child->name_size());
                NODE_PROP(obj, "type", typeStr);

                v8::Local<v8::Object> obj_attr = JSUtils::NewObject(cx);
                NODE_PROP(obj, "attributes", obj_attr);
                for (xml_attribute<> *attr = child->first_attribute();
                     attr != NULL; attr = attr->next_attribute()) {
                    v8::Local<v8::String> str = NODE_STR(attr->value(), attr->value_size());
                    NODE_PROP(obj_attr, attr->name(), str);
                }

                if (!strncasecmp(child->name(), CONST_STR_LEN("script"))
                        || !strncasecmp(child->name(), CONST_STR_LEN("template"))
                        || !strncasecmp(child->name(), CONST_STR_LEN("nss"))) {
                    v8::Local<v8::Object> objChildren = JSUtils::NewObject(cx);
                    v8::Local<v8::Object> childrenArray = JSUtils::NewArray(cx, 1);

                    BlankCDATA(child->value(), child->value_size());

                    v8::Local<v8::String> typeStr = NODE_STR("textNode", 8);
                    v8::Local<v8::String> childStr = NODE_STR(child->value(), child->value_size());

                    NODE_PROP(objChildren, "type", typeStr);
                    NODE_PROP(objChildren, "text", childStr);

                    JSUtils::SetElement(cx, childrenArray, 0, objChildren);

                    NODE_PROP(obj, "children", childrenArray);
                } else {
                    v8::Local<v8::Object> objChildren = BuildLSTFromNode(cx, *child);
                    NODE_PROP(obj, "children", objChildren);
                }
            } break;
            default:
                skip = true;
                break;
        }

        if (skip) {
            continue;
        }
        /* push to input array */
        JSUtils::SetElement(cx, input, idx++, obj);
    }
    return input;
#undef NODE_PROP
}

/*
    <canvas>
        <next></next>
    </canvas>
    <foo></foo>
*/
v8::Local<v8::Object> NML::buildLST(rapidxml::xml_node<> &node)
{
    return BuildLSTFromNode(m_Njs->m_Cx, node);
}

static int delete_stream(void *arg)
{
    Stream *stream = static_cast<Stream *>(arg);

    delete stream;

    return 0;
}

void NML::onMessage(const SharedMessages::Message &msg)
{
    switch (msg.event()) {
        case Stream::kEvents_ReadBuffer: {
            buffer *buf = static_cast<buffer *>(msg.m_Args[0].toPtr());

            /*
                Some stream can have dynamic path (e.g http 301 or 302).
                We make sure to update the root path in that case
            */
            const char *streamPath = m_Stream->getPath();

            if (streamPath != NULL) {
                Path path(streamPath);
                Path::CD(path.dir());
                Path::Chroot(path.dir());
            }

            this->onGetContent((const char *)buf->data, buf->used);
            break;
        }
        case Stream::kEvents_Error: {
            Interface::__NidiumUI->applicationFailed("its file can't be read");
            break;
        }
        default:
            break;
    }
}

void NML::onGetContent(const char *data, size_t len)
{
    rapidxml::xml_document<> doc;

    Core::Utils::StartupMark("NML read");

    char *data_nullterminated;
    bool needRelease = false;

    if (data[len] != '\0') {
        data_nullterminated = static_cast<char *>(malloc(len + 1));
        memcpy(data_nullterminated, data, len);
        data_nullterminated[len] = '\0';
        needRelease              = true;
    } else {
        // TODO: new style cast
        data_nullterminated = (char *)(data);
    }

    m_Assets = new Assets(NML_onAssetsItemRead, NML_onAssetsReady, this);

    bool ret = this->loadData(data_nullterminated, len, doc);

    this->loadDefaultItems();

    m_Assets->endListUpdate(m_Net);

    if (ret) {
        if (m_LST) {
            m_JSObjectLST.set(m_Njs->getJSContext(), this->buildLST(*m_LST));
        }
    } else {
        /* Not a valid NML : loadData() said what is wrong, in an alert */
        Interface::__NidiumUI->applicationFailed("its file isn't a valid NML",
                                                 true);
    }

    /* Invalidate LST node since memory pool is free'd */
    m_LST = NULL;
    /* Stream has ended */
    nl_global *net = m_Net;
    timer_dispatch_async(delete_stream, m_Stream);
    m_Stream = NULL;

    if (needRelease) {
        free(data_nullterminated);
    }
}

NML::~NML()
{
    m_JSObjectLST.reset();

    if (m_Stream) {
        delete m_Stream;
    }

    if (m_Assets) {
        delete m_Assets;
    }

    if (m_Meta.title) {
        free(m_Meta.title);
    }

    Path::CD(NULL);
    Path::Chroot(NULL);
}
// }}}

// {{{ Assets
void NML::onAssetsItemReady(Assets::Item *item)
{
    NMLTag tag;
    memset(&tag, 0, sizeof(NMLTag));
    size_t len = 0;

    const unsigned char *data = item->get(&len);

    /*
        The framework is loaded before the window exists
        (UIInterface::createWindow()), nothing else is : getUI() makes it
    */
    if (strcmp(item->getTagName() ? item->getTagName() : "", "__NidiumPreload__") != 0) {
        Context::GetObject<Frontend::Context>(m_Njs)->getUI();
    }

    tag.tag              = item->getTagName();
    tag.id               = item->getName();
    tag.content.data     = data;
    tag.content.len      = len;
    tag.content.isBinary = false;

    if (data != NULL) {

        switch (item->m_FileType) {
            case Assets::Item::ITEM_SCRIPT: {
                const bool preload
                    = strcmp(item->getTagName(), "__NidiumPreload__") == 0;
                bool isModule = item->m_IsModule;

                if (!isModule && Binding::IsTypeScriptPath(item->getName())
                    && Binding::JSModuleLoader::HasESMSyntax(
                        reinterpret_cast<const char *>(data), len)) {
                    isModule = true;
                }

                if (isModule && !preload) {
                    m_DeferredModules.push_back({ std::string((const char *)data, len),
                                                  item->getName(),
                                                  item->m_IsInline });
                } else if (isModule) {
                    m_Njs->LoadModuleContent((char *)data, len, item->getName(),
                                             item->m_IsInline);
                } else {
                    m_Njs->LoadScriptContent((char *)data, len,
                                             item->getName(), true);
                }

                Core::Utils::StartupMark(item->getName() ? item->getName() : "script");

                if (preload) {
                    v8::Isolate *cx = m_Njs->getJSContext();
                    v8::Local<v8::Object> gbl = cx->GetCurrentContext()->Global();
                    v8::Local<v8::Value> args[2];
                    JSObjectBuilder obj(cx);
                    v8::Local<v8::Value> rval;

                    args[0] = JSUtils::ObjectOrNullValue(cx, obj.obj());

                    for (auto &it : m_AppAttr) {
                        obj.set(it.first.c_str(), it.second.c_str());
                    }

                    args[1] = JSUtils::ObjectOrNullValue(cx, m_JSObjectLST);

                    JSUtils::CallFunctionName(cx, gbl, "__nidiumPreload", args,
                                        &rval);

                    Core::Utils::StartupMark("framework loaded (__nidiumPreload)");

                    /* The window, for what follows */
                    Context::GetObject<Frontend::Context>(m_Njs)->getUI();
                }

                break;
            }
            case Assets::Item::ITEM_NSS: {
                JSDocument *jdoc = JSDocument::GetInstanceSingleton();
                if (jdoc == NULL) {
                    return;
                }

                jdoc->populateStyle(m_Njs->m_Cx, reinterpret_cast<const char *>(data), len,
                                    item->getName());
                break;
            }
            default:
                break;
        }
    }
    /* TODO: allow the callback to change content ? */

    JSWindow::GetObject(m_Njs)->assetReady(tag);
}

static void NML_onAssetsItemRead(Assets::Item *item, void *arg)
{
    class NML *nml = static_cast<class NML *>(arg);

    nml->onAssetsItemReady(item);
}

void NML::onAssetsBlockReady(Assets *asset)
{
    v8::Local<v8::Object> lstObj = m_JSObjectLST;
    JSWindow *window = JSWindow::GetObject(m_Njs);

    Core::Utils::StartupMark("assets ready");

    /* With its window, if nothing asked for it yet */
    Interface::UIInterface *ui = Context::GetObject<Frontend::Context>(m_Njs)->getUI();

    /* The layout is made */
    window->onReady(lstObj);
    Core::Utils::StartupMark("layout created (ready)");

    /*
        Then the module scripts run, in order. The ones that import over HTTP
        or wait (top-level await) end later: nothing waits for them.
    */
    std::vector<DeferredModule> modules;
    modules.swap(m_DeferredModules);

    for (DeferredModule &module : modules) {
        m_Njs->LoadModuleContent(module.source.data(), module.source.size(),
                                 module.name.c_str(), module.isInline);
    }

    window->onLoaded();

    /* What the next frame draws is what the application shows first */
    if (ui) {
        ui->applicationReady();
    }
}

static void NML_onAssetsReady(Assets *assets, void *arg)
{
    class NML *nml = static_cast<class NML *>(arg);

    nml->onAssetsBlockReady(assets);
}
// }}}

// {{{ xml
/* The name of the tag is |name| (not only starts with it : <title>, <titlebar>) */
static bool MetaTagIs(rapidxml::xml_node<> *node, const char *name)
{
    size_t len = strlen(name);

    return node->name_size() == len
           && strncasecmp(node->name(), name, len) == 0;
}

NML::nidium_xml_ret_t NML::loadMeta(rapidxml::xml_node<> &node)
{
    using namespace rapidxml;

    if (m_Meta.loaded) {
        return NIDIUM_XML_ERR_META_MULTIPLE;
    }

    for (xml_node<> *child = node.first_node(); child != NULL;
         child = child->next_sibling()) {
        if (MetaTagIs(child, "title")) {
            if (m_Meta.title) free(m_Meta.title);

            m_Meta.title = static_cast<char *>(
                malloc(sizeof(char) * (child->value_size() + 1)));

            memcpy(m_Meta.title, child->value(), child->value_size());
            m_Meta.title[child->value_size()] = '\0';

        } else if (MetaTagIs(child, "viewport")) {
            char *pos;
            if ((pos = static_cast<char *>(
                     memchr(child->value(), 'x', child->value_size())))
                == NULL) {

                return NIDIUM_XML_ERR_VIEWPORT_SIZE;
            }
            *pos      = '\0';
            int width = atoi(child->value());
            if (width < 1 || width > XML_VP_MAX_WIDTH) {
                return NIDIUM_XML_ERR_VIEWPORT_SIZE;
            }
            m_Meta.size.width = width;
            *static_cast<char *>(child->value() + child->value_size()) = '\0';

            int height = atoi(pos + 1);

            if (height < 0 || height > XML_VP_MAX_HEIGHT) {
                return NIDIUM_XML_ERR_VIEWPORT_SIZE;
            }
            m_Meta.size.height = height;
        } else if (MetaTagIs(child, "identifier")) {
            if (child->value_size() > 128) {
                return NIDIUM_XML_ERR_IDENTIFIER_TOOLONG;
            }
            if (m_Meta.identifier) free(m_Meta.identifier);

            m_Meta.identifier = static_cast<char *>(
                malloc(sizeof(char) * (child->value_size() + 1)));

            memcpy(m_Meta.identifier, child->value(), child->value_size());
            m_Meta.identifier[child->value_size()] = '\0';
        } else if (MetaTagIs(child, "windowbuttons")) {
            /* <windowbuttons>20,24</windowbuttons> : the left of the first button and their top, in points */
            std::string value(child->value(), child->value_size());
            int x = 0, y = 0;

            if (sscanf(value.c_str(), "%d,%d", &x, &y) == 2 && x >= 0 && y >= 0 && x < 4096 && y < 4096) {
                m_Meta.buttons.x = x;
                m_Meta.buttons.y = y;
            }
        } else if (MetaTagIs(child, "minsize")) {
            /*
                <minsize>900x600</minsize> : the smallest size the user can give a window that is
                resizable, in points. What a layout needs to stay readable : under it, flex items
                shrink below their content. Left alone when it isn't two numbers.
            */
            std::string value(child->value(), child->value_size());
            int width = 0, height = 0;

            if (sscanf(value.c_str(), "%dx%d", &width, &height) == 2 && width > 0 && height > 0
                && width <= XML_VP_MAX_WIDTH && height <= XML_VP_MAX_HEIGHT) {
                m_Meta.min.width  = width;
                m_Meta.min.height = height;
            }
        } else if (MetaTagIs(child, "orientation")) {
            /*
                <orientation>landscape</orientation> : where the screen turns (a phone), the window
                only does in that one ("portrait", "landscape" ; anything else : both)
            */
            std::string value(child->value(), child->value_size());

            m_Meta.orientation = strcasecmp(value.c_str(), "landscape") == 0
                                     ? kOrientation_Landscape
                                     : strcasecmp(value.c_str(), "portrait") == 0
                                           ? kOrientation_Portrait
                                           : kOrientation_Any;
        } else if (MetaTagIs(child, "statusbar")) {
            /* <statusbar>light</statusbar> : "dark", "light" (the color of its text) or "hidden" */
            std::string value(child->value(), child->value_size());

            m_Meta.statusBar
                = strcasecmp(value.c_str(), "dark") == 0
                      ? kStatusBar_Dark
                      : strcasecmp(value.c_str(), "light") == 0
                            ? kStatusBar_Light
                            : strcasecmp(value.c_str(), "hidden") == 0
                                  ? kStatusBar_Hidden
                                  : kStatusBar_Default;
        } else if (MetaTagIs(child, "resizable")) {
            /*
                <resizable>true</resizable> : the user can resize the window
            */
            m_Meta.resizable = !(child->value_size() == 5
                && strncasecmp(child->value(), "false", 5) == 0);
        } else if (MetaTagIs(child, "titlebar")) {
            /*
                <titlebar>custom</titlebar> : no title bar of the system, the
                application draws its own (see window.setTitleBarArea())
            */
            std::string style(child->value(), child->value_size());

            if (strcasecmp(style.c_str(), "custom") == 0) {
                m_Meta.titleBarStyle = "custom";
            } else if (strcasecmp(style.c_str(), "nidium") == 0) {
                /*
                    <titlebar>nidium</titlebar> : a custom title bar that the
                    framework draws, translucent over an acrylic backdrop,
                    with rounded corners (unless the meta says otherwise)
                */
                m_Meta.titleBarStyle = "nidium";
            } else {
                m_Meta.titleBarStyle = "system";
            }
            m_Meta.customTitleBar = strcmp(m_Meta.titleBarStyle, "system") != 0;
            /*
                <titlebar>hidden</titlebar> : no title bar. What the application draws goes up to
                the top of the window, the buttons of the system stay over it, and the window is
                moved from what the application says (canvas.windowDrag, "app-region" in CSS).
                Where the system has it (macOS) : the title bar stays elsewhere.
            */
            m_Meta.titleBarHidden = strcasecmp(style.c_str(), "hidden") == 0;
        } else if (MetaTagIs(child, "radius")) {
            /* <radius>10</radius> : the corners of the window are rounded */
            m_Meta.cornerRadius = atoi(std::string(child->value(), child->value_size()).c_str());
        } else if (MetaTagIs(child, "access")) {
            /*
                <access>../apps</access> : a directory the application can
                use besides its own (relative to it, or absolute). One tag
                per directory.
            */
            std::string dir(child->value(), child->value_size());

            if (!Core::Path::AllowDir(dir.c_str())) {
                ndm_logf(NDM_LOG_ERROR, "NML", "<access> : no directory %s", dir.c_str());
            }
        } else if (MetaTagIs(child, "backdrop")) {
            /*
                <backdrop>acrylic</backdrop> or "mica" : the transparent pixels
                of the window show the blurred desktop (Windows)
            */
            size_t len = std::min(child->value_size(), sizeof(m_Meta.backdrop) - 1);
            memcpy(m_Meta.backdrop, child->value(), len);
            m_Meta.backdrop[len] = '\0';
        }
    }

    if (strcmp(m_Meta.titleBarStyle, "nidium") == 0) {
        if (m_Meta.cornerRadius < 0) {
            m_Meta.cornerRadius = 10;
        }
        if (!m_Meta.backdrop[0]) {
            strcpy(m_Meta.backdrop, "acrylic");
        }
    }

    if (this->getMetaWidth() == 0) {
        m_Meta.size.width = XML_VP_DEFAULT_WIDTH;
    }
    if (this->getMetaHeight() == 0) {
        m_Meta.size.height = XML_VP_DEFAULT_HEIGHT;
    }

    m_Meta.loaded = true;

    m_Loaded(m_LoadedArg);

    return NIDIUM_XML_OK;
}

NML::nidium_xml_ret_t NML::loadAssets(rapidxml::xml_node<> &node)
{

    if (!m_Meta.loaded) return NIDIUM_XML_ERR_META_MISSING;

    using namespace rapidxml;

    this->loadDefaultItems();

    for (xml_node<> *child = node.first_node(); child != NULL;
         child               = child->next_sibling()) {
        xml_attribute<> *src = NULL;
        Assets::Item *item   = NULL;

        if ((src = child->first_attribute("src"))) {
            item = new Assets::Item(src->value(), Assets::Item::ITEM_UNKNOWN,
                                    m_Net);

            /* Name could be automatically changed afterward */
            item->setName(src->value());

            m_Assets->addToPendingList(item);
        } else {
            item = new Assets::Item(NULL, Assets::Item::ITEM_UNKNOWN, m_Net);
            item->setName("inline"); /* TODO: NML name */
            item->m_IsInline = true;
            m_Assets->addToPendingList(item);

            /*
                A script in a CDATA section can have what XML refuses (a < in
                the code): the section is then its content
            */
            xml_node<> *cdata = child->first_node();

            while (cdata && cdata->type() != node_cdata) {
                cdata = cdata->next_sibling();
            }

            if (cdata && child->value_size() == 0) {
                item->setContent(cdata->value(), cdata->value_size(), true);
            } else {
                BlankCDATA(child->value(), child->value_size());
                item->setContent(child->value(), child->value_size(), true);
            }
        }

        item->setTagName(child->name());

        if (!strncasecmp(child->name(), CONST_STR_LEN("script"))) {
            xml_attribute<> *type = child->first_attribute("type");
            xml_attribute<> *lang = child->first_attribute("lang");

            item->m_FileType = Assets::Item::ITEM_SCRIPT;
            item->m_IsModule = type && strcasecmp(type->value(), "module") == 0;
            if (item->m_IsInline && lang
                && (strcasecmp(lang->value(), "ts") == 0
                    || strcasecmp(lang->value(), "typescript") == 0)) {
                item->setName("inline.ts");
            }
        } else if (!strncasecmp(child->name(), CONST_STR_LEN("style"))) {
            item->m_FileType = Assets::Item::ITEM_NSS;
        }
        // ndm_logf(NDM_LOG_DEBUG, "NML", "Node : %s", child->name());
    }

    return NIDIUM_XML_OK;
}

NML::nidium_xml_ret_t NML::parseNode(rapidxml::xml_node<> &node)
{
    if (!m_Meta.loaded) return NIDIUM_XML_ERR_META_MISSING;

    if (!m_LST) {
        m_LST = node.document()->allocate_node(rapidxml::node_element);
    }

    m_LST->append_node(node.document()->clone_node(&node));

    return NIDIUM_XML_OK;
}

// }}}

} // namespace Frontend
} // namespace Nidium
