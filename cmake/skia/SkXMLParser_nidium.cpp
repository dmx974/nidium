/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    SkXMLParser without expat (replaces src/xml/SkXMLParser.cpp) : what SkDOM
    and the SVG module need. A small non-validating parser : elements,
    attributes, text, CDATA sections, character and predefined entity
    references. Comments, processing instructions and the DOCTYPE are
    skipped. As Skia does with expat, a document declaring entities is
    refused (no expansion, see CVE-2013-0340).

    Like expat, the text between two tags is given at once, and nothing
    outside of the root element is given.
*/

#include "src/xml/SkXMLParser.h"

#include "include/core/SkStream.h"
#include "include/core/SkString.h"
#include "include/core/SkTypes.h"
#include "include/private/SkTo.h"

#include <algorithm>
#include <array>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

static const auto gErrorStrings = std::to_array<const char *>({
    "empty or missing file ",
    "unknown element ",
    "unknown attribute name ",
    "error in attribute value ",
    "duplicate ID ",
    "unknown error ",
});

SkXMLParserError::SkXMLParserError() : fCode(kNoError), fLineNumber(-1), fNativeCode(-1)
{
    reset();
}

SkXMLParserError::~SkXMLParserError()
{
}

void SkXMLParserError::getErrorString(SkString* str) const
{
    SkASSERT(str);
    SkString temp;
    if (fCode != kNoError) {
        if ((unsigned)fCode < std::size(gErrorStrings)) {
            temp.set(gErrorStrings[fCode - 1]);
        }
        temp.append(fNoun);
    } else {
        SkXMLParser::GetNativeErrorString(fNativeCode, &temp);
    }
    str->append(temp);
}

void SkXMLParserError::reset()
{
    fCode       = kNoError;
    fLineNumber = -1;
    fNativeCode = -1;
}

namespace {

void AppendUTF8(std::string& out, uint32_t c)
{
    if (c < 0x80) {
        out += (char)c;
    } else if (c < 0x800) {
        out += (char)(0xC0 | (c >> 6));
        out += (char)(0x80 | (c & 0x3F));
    } else if (c < 0x10000) {
        out += (char)(0xE0 | (c >> 12));
        out += (char)(0x80 | ((c >> 6) & 0x3F));
        out += (char)(0x80 | (c & 0x3F));
    } else if (c < 0x110000) {
        out += (char)(0xF0 | (c >> 18));
        out += (char)(0x80 | ((c >> 12) & 0x3F));
        out += (char)(0x80 | ((c >> 6) & 0x3F));
        out += (char)(0x80 | (c & 0x3F));
    }
}

bool IsSpace(char c)
{
    return c == ' ' || c == '\t' || c == '\n' || c == '\r';
}

bool IsNameEnd(char c)
{
    return IsSpace(c) || c == '/' || c == '>' || c == '=' || c == '\0';
}

class Tokenizer {
public:
    Tokenizer(SkXMLParser* parser, const char* data, size_t len)
            : fParser(parser), fCur(data), fEnd(data + len) {}

    bool run()
    {
        /* A byte order mark */
        if (fEnd - fCur >= 3 && memcmp(fCur, "\xEF\xBB\xBF", 3) == 0) {
            fCur += 3;
        }

        bool sawRoot = false;

        while (fCur < fEnd) {
            if (*fCur != '<') {
                if (!this->readText()) {
                    return false;
                }
                continue;
            }

            if (this->startsWith("<!--")) {
                if (!this->skipPast("-->")) {
                    return false;
                }
            } else if (this->startsWith("<![CDATA[")) {
                fCur += 9;
                const char* end = this->find("]]>");
                if (!end) {
                    return false;
                }
                if (!fStack.empty()) {
                    fText.append(fCur, end - fCur);
                }
                fCur = end + 3;
            } else if (this->startsWith("<?")) {
                if (!this->skipPast("?>")) {
                    return false;
                }
            } else if (this->startsWith("<!")) {
                if (!this->skipDeclaration()) {
                    return false;
                }
            } else if (this->startsWith("</")) {
                if (!this->readEndTag()) {
                    return false;
                }
            } else {
                if (fStack.empty() && sawRoot) {
                    /* A second root element */
                    return false;
                }
                sawRoot = true;
                if (!this->readStartTag()) {
                    return false;
                }
            }
        }

        return sawRoot && fStack.empty();
    }

private:
    bool startsWith(const char* str) const
    {
        size_t len = strlen(str);
        return (size_t)(fEnd - fCur) >= len && memcmp(fCur, str, len) == 0;
    }

    const char* find(const char* str) const
    {
        size_t len = strlen(str);
        for (const char* p = fCur; p + len <= fEnd; p++) {
            if (memcmp(p, str, len) == 0) {
                return p;
            }
        }
        return nullptr;
    }

    bool skipPast(const char* str)
    {
        const char* end = this->find(str);
        if (!end) {
            return false;
        }
        fCur = end + strlen(str);
        return true;
    }

    /* <!DOCTYPE ...> and its internal subset, refused if it declares entities */
    bool skipDeclaration()
    {
        int brackets = 0;
        char quote   = 0;

        for (const char* p = fCur + 2; p < fEnd; p++) {
            if (quote) {
                if (*p == quote) {
                    quote = 0;
                }
            } else if (*p == '"' || *p == '\'') {
                quote = *p;
            } else if (*p == '[') {
                brackets++;
            } else if (*p == ']') {
                brackets--;
            } else if (*p == '<' && (size_t)(fEnd - p) >= 8 && memcmp(p, "<!ENTITY", 8) == 0) {
                SkDEBUGF("entity declaration found, stopping processing");
                return false;
            } else if (*p == '>' && brackets <= 0) {
                fCur = p + 1;
                return true;
            }
        }

        return false;
    }

    /* An entity reference at |fCur| ('&') appended to |out| */
    void readReference(std::string& out)
    {
        const char* semi = static_cast<const char*>(memchr(fCur, ';', std::min<size_t>(fEnd - fCur, 12)));

        if (!semi) {
            out += *fCur++;
            return;
        }

        std::string name(fCur + 1, semi - fCur - 1);

        if (name == "lt") {
            out += '<';
        } else if (name == "gt") {
            out += '>';
        } else if (name == "amp") {
            out += '&';
        } else if (name == "quot") {
            out += '"';
        } else if (name == "apos") {
            out += '\'';
        } else if (name.size() > 1 && name[0] == '#') {
            bool hex      = name[1] == 'x' || name[1] == 'X';
            const char* s = name.c_str() + (hex ? 2 : 1);
            char* endp    = nullptr;
            unsigned long c = strtoul(s, &endp, hex ? 16 : 10);

            if (*s == '\0' || *endp != '\0') {
                out += *fCur++;
                return;
            }
            AppendUTF8(out, (uint32_t)c);
        } else {
            /* Unknown : kept as it is */
            out += *fCur++;
            return;
        }

        fCur = semi + 1;
    }

    bool readText()
    {
        while (fCur < fEnd && *fCur != '<') {
            if (*fCur == '&') {
                if (fStack.empty()) {
                    fCur++;
                } else {
                    this->readReference(fText);
                }
            } else {
                if (!fStack.empty()) {
                    fText += *fCur;
                }
                fCur++;
            }
        }

        return true;
    }

    void flushText()
    {
        if (!fText.empty()) {
            fParser->text(fText.data(), SkToInt(fText.size()));
            fText.clear();
        }
    }

    bool readName(std::string& name)
    {
        const char* start = fCur;

        while (fCur < fEnd && !IsNameEnd(*fCur)) {
            fCur++;
        }
        name.assign(start, fCur - start);

        return !name.empty();
    }

    void skipSpaces()
    {
        while (fCur < fEnd && IsSpace(*fCur)) {
            fCur++;
        }
    }

    bool readStartTag()
    {
        std::string name;

        fCur++;
        if (!this->readName(name)) {
            return false;
        }

        this->flushText();
        fParser->startElement(name.c_str());

        for (;;) {
            this->skipSpaces();

            if (fCur >= fEnd) {
                return false;
            }

            if (*fCur == '>') {
                fCur++;
                fStack.push_back(name);
                return true;
            }

            if (*fCur == '/') {
                if (fCur + 1 >= fEnd || fCur[1] != '>') {
                    return false;
                }
                fCur += 2;
                fParser->endElement(name.c_str());
                return true;
            }

            std::string attr, value;

            if (!this->readName(attr)) {
                return false;
            }
            this->skipSpaces();
            if (fCur >= fEnd || *fCur != '=') {
                return false;
            }
            fCur++;
            this->skipSpaces();
            if (fCur >= fEnd || (*fCur != '"' && *fCur != '\'')) {
                return false;
            }

            char quote = *fCur++;

            while (fCur < fEnd && *fCur != quote) {
                if (*fCur == '&') {
                    this->readReference(value);
                } else if (*fCur == '<') {
                    return false;
                } else {
                    /* Attribute-value normalization */
                    value += IsSpace(*fCur) ? ' ' : *fCur;
                    fCur++;
                }
            }
            if (fCur >= fEnd) {
                return false;
            }
            fCur++;

            fParser->addAttribute(attr.c_str(), value.c_str());
        }
    }

    bool readEndTag()
    {
        std::string name;

        fCur += 2;
        if (!this->readName(name)) {
            return false;
        }
        this->skipSpaces();
        if (fCur >= fEnd || *fCur != '>') {
            return false;
        }
        fCur++;

        if (fStack.empty() || fStack.back() != name) {
            return false;
        }
        fStack.pop_back();

        this->flushText();
        fParser->endElement(name.c_str());

        return true;
    }

    SkXMLParser* fParser;
    const char* fCur;
    const char* fEnd;
    std::vector<std::string> fStack;
    std::string fText;
};

}  // namespace

SkXMLParser::SkXMLParser(SkXMLParserError* parserError) : fParser(nullptr), fError(parserError)
{
}

SkXMLParser::~SkXMLParser()
{
}

bool SkXMLParser::parse(SkStream& docStream)
{
    if (docStream.getMemoryBase() && docStream.hasLength()) {
        const char* base = reinterpret_cast<const char*>(docStream.getMemoryBase());
        size_t pos       = docStream.getPosition();

        return this->parse(base + pos, docStream.getLength() - pos);
    }

    std::string data;
    char buffer[4096];
    size_t len;

    while ((len = docStream.read(buffer, sizeof(buffer))) > 0) {
        data.append(buffer, len);
    }

    return this->parse(data.data(), data.size());
}

bool SkXMLParser::parse(const char doc[], size_t len)
{
    Tokenizer tokenizer(this, doc, len);

    if (!tokenizer.run()) {
        SkDEBUGF("XML parse error\n");
        return false;
    }

    return true;
}

void SkXMLParser::GetNativeErrorString(int error, SkString* str)
{
}

bool SkXMLParser::startElement(const char elem[])
{
    return this->onStartElement(elem);
}

bool SkXMLParser::addAttribute(const char name[], const char value[])
{
    return this->onAddAttribute(name, value);
}

bool SkXMLParser::endElement(const char elem[])
{
    return this->onEndElement(elem);
}

bool SkXMLParser::text(const char text[], int len)
{
    return this->onText(text, len);
}

bool SkXMLParser::onStartElement(const char elem[]) { return false; }
bool SkXMLParser::onAddAttribute(const char name[], const char value[]) { return false; }
bool SkXMLParser::onEndElement(const char elem[]) { return false; }
bool SkXMLParser::onText(const char text[], int len) { return false; }
