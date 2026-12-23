/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/JSDataTable.h"

#include <cstring>
#include <string>

#include "Binding/JSUtils.h"

using Nidium::Core::DataTable;

namespace Nidium {
namespace Binding {

namespace {

bool ToText(v8::Isolate *cx, v8::Local<v8::Value> value, std::string *out)
{
    v8::Local<v8::String> string = JSUtils::ToString(cx, value);

    if (string.IsEmpty()) {
        return false;
    }

    JSAutoByteString bytes(cx, string);

    out->assign(bytes.ptr(), bytes.length());

    return true;
}

} // namespace

// {{{ Arguments
bool JSDataTable::columnOf(v8::Isolate *cx, v8::Local<v8::Value> value, uint32_t *column, bool isText)
{
    if (!JSUtils::ToUint32(cx, value, column)) {
        return false;
    }
    if (*column >= m_Table.columns() || (isText && m_Table.typeOf(*column) != DataTable::kType_Text)) {
        JSUtils::ReportError(cx, "DataTable: no such column");
        return false;
    }

    return true;
}

bool JSDataTable::cellOf(v8::Isolate *cx, JSCallArgs &args, uint32_t *column, uint32_t *row)
{
    if (!this->columnOf(cx, args[0], column, true) || !JSUtils::ToUint32(cx, args[1], row)) {
        return false;
    }
    if (*row >= m_Table.length()) {
        JSUtils::ReportError(cx, "DataTable: no such row");
        return false;
    }

    return true;
}

/* The rows of a Uint32Array, all of them in the table */
bool JSDataTable::rowsOf(v8::Isolate *cx, v8::Local<v8::Value> value, std::vector<uint32_t> *rows)
{
    bool inside = true;

    if (!JSUtils::WithTypedArray<uint32_t>(cx, value, [&](const uint32_t *data, size_t length) {
            rows->assign(data, data + length);
            for (uint32_t row : *rows) {
                inside = inside && row < m_Table.length();
            }
        })) {
        return false;
    }
    if (!inside) {
        JSUtils::ReportError(cx, "DataTable: no such row");
    }

    return inside;
}
// }}}

// {{{ Methods
/* new DataTable([type, type...]) */
JSDataTable *JSDataTable::Constructor(v8::Isolate *cx, JSCallArgs &args, v8::Local<v8::Object> obj)
{
    std::vector<DataTable::Type> types;

    if (!args.get(0)->IsArray()) {
        JSUtils::ReportError(cx, "DataTable: the types of the columns are expected");
        return nullptr;
    }

    v8::Local<v8::Array> list = args[0].As<v8::Array>();

    for (uint32_t i = 0; i < list->Length(); i++) {
        v8::Local<v8::Value> value;
        uint32_t type = 0;

        if (!list->Get(cx->GetCurrentContext(), i).ToLocal(&value) || !JSUtils::ToUint32(cx, value, &type)) {
            return nullptr;
        }
        if (type > DataTable::kType_Text) {
            JSUtils::ReportError(cx, "DataTable: no such type");
            return nullptr;
        }
        types.push_back(static_cast<DataTable::Type>(type));
    }

    return new JSDataTable(types);
}

/* setLength(length, [array or null...]) : the typed array that has the numbers of each column */
bool JSDataTable::JS_setLength(v8::Isolate *cx, JSCallArgs &args)
{
    uint32_t length = 0;

    if (!JSUtils::ToUint32(cx, args[0], &length)) {
        return false;
    }

    if (args.get(1)->IsArray()) {
        v8::Local<v8::Array> list = args[1].As<v8::Array>();

        for (uint32_t i = 0; i < m_Table.columns(); i++) {
            v8::Local<v8::Value> value;
            DataTable::Type type = m_Table.typeOf(i);
            void *memory         = nullptr;
            size_t rows          = 0;

            if (type == DataTable::kType_Text) {
                continue;
            }
            if (!list->Get(cx->GetCurrentContext(), i).ToLocal(&value)) {
                return false;
            }

            switch (type) {
                case DataTable::kType_Number:
                    memory = JSUtils::TypedArrayData<double>(value, &rows);
                    break;
                case DataTable::kType_Float:
                    memory = JSUtils::TypedArrayData<float>(value, &rows);
                    break;
                case DataTable::kType_Int:
                    memory = JSUtils::TypedArrayData<int32_t>(value, &rows);
                    break;
                case DataTable::kType_Bool:
                    memory = JSUtils::TypedArrayData<uint8_t>(value, &rows);
                    break;
                case DataTable::kType_Text:
                    break;
            }
            /* An array without elements has no memory : it has room for no row, which is checked below */
            if (!memory && !(value->IsTypedArray() && value.As<v8::TypedArray>()->Length() == 0)) {
                JSUtils::ReportError(cx, "DataTable: a column has a typed array of its type");
                return false;
            }
            m_Stores[i] = { value.As<v8::TypedArray>()->Buffer()->GetBackingStore(), rows };
            m_Table.setMemory(i, memory);
        }
    }

    for (uint32_t i = 0; i < m_Table.columns(); i++) {
        if (m_Table.typeOf(i) != DataTable::kType_Text && m_Stores[i].rows < length) {
            JSUtils::ReportError(cx, "DataTable: a column has no room for this many rows");
            return false;
        }
    }

    m_Table.setLength(length);

    return true;
}

/* changed(column) : something was written in its array */
bool JSDataTable::JS_changed(v8::Isolate *cx, JSCallArgs &args)
{
    uint32_t column = 0;

    if (!this->columnOf(cx, args[0], &column, false)) {
        return false;
    }
    m_Table.changed(column);

    return true;
}

bool JSDataTable::JS_text(v8::Isolate *cx, JSCallArgs &args)
{
    uint32_t column = 0, row = 0;

    if (!this->cellOf(cx, args, &column, &row)) {
        return false;
    }

    std::string_view text        = m_Table.text(column, row);
    v8::Local<v8::String> string = JSUtils::NewString(cx, text.data(), text.size());

    if (string.IsEmpty()) {
        return false;
    }
    args.rval().setString(string);

    return true;
}

bool JSDataTable::JS_setText(v8::Isolate *cx, JSCallArgs &args)
{
    uint32_t column = 0, row = 0;
    std::string text;

    if (!this->cellOf(cx, args, &column, &row) || !ToText(cx, args[2], &text)) {
        return false;
    }
    m_Table.setText(column, row, text);

    return true;
}

/* setTexts(column, row, [text...]) : of the rows from |row| */
bool JSDataTable::JS_setTexts(v8::Isolate *cx, JSCallArgs &args)
{
    uint32_t column = 0, row = 0;

    if (!this->columnOf(cx, args[0], &column, true) || !JSUtils::ToUint32(cx, args[1], &row)) {
        return false;
    }
    if (!args.get(2)->IsArray()) {
        JSUtils::ReportError(cx, "DataTable.setTexts: an array is expected");
        return false;
    }

    v8::Local<v8::Array> list = args[2].As<v8::Array>();
    std::string text;

    for (uint32_t i = 0, count = list->Length(); i < count; i++) {
        /* A handle per text : a million of them would stay until the call ends */
        v8::HandleScope scope(cx);
        v8::Local<v8::Value> value;

        if (!list->Get(cx->GetCurrentContext(), i).ToLocal(&value) || !ToText(cx, value, &text)) {
            return false;
        }
        /* Asked each time : the conversion of an object runs JS, which can take rows out */
        if (static_cast<uint64_t>(row) + i >= m_Table.length()) {
            JSUtils::ReportError(cx, "DataTable: no such row");
            return false;
        }
        m_Table.setText(column, row + i, text);
    }

    return true;
}

/* keep(rows) : the others go, the ones that stay are moved to 0, 1, 2... */
bool JSDataTable::JS_keep(v8::Isolate *cx, JSCallArgs &args)
{
    std::vector<uint32_t> rows;

    if (!this->rowsOf(cx, args[0], &rows)) {
        return false;
    }
    for (size_t i = 1; i < rows.size(); i++) {
        if (rows[i] <= rows[i - 1]) {
            JSUtils::ReportError(cx, "DataTable.keep: the rows are in their order");
            return false;
        }
    }
    m_Table.keep(rows);

    return true;
}

/* query([column, test, value...], column or -1, descending) : the rows, as a Uint32Array */
bool JSDataTable::JS_query(v8::Isolate *cx, JSCallArgs &args)
{
    std::vector<DataTable::Filter> filters;
    DataTable::Sort sort;

    if (args.get(0)->IsArray()) {
        v8::Local<v8::Array> list = args[0].As<v8::Array>();

        for (uint32_t i = 0; i + 2 < list->Length(); i += 3) {
            v8::Local<v8::Value> column, test, value;
            v8::Local<v8::Context> context = cx->GetCurrentContext();
            DataTable::Filter filter;
            uint32_t which = 0;

            if (!list->Get(context, i).ToLocal(&column) || !list->Get(context, i + 1).ToLocal(&test)
                || !list->Get(context, i + 2).ToLocal(&value) || !this->columnOf(cx, column, &filter.column, false)
                || !JSUtils::ToUint32(cx, test, &which)) {
                return false;
            }
            if (which > DataTable::kTest_StartsWith) {
                JSUtils::ReportError(cx, "DataTable.query: no such test");
                return false;
            }
            filter.test = static_cast<DataTable::Test>(which);
            if (m_Table.typeOf(filter.column) == DataTable::kType_Text ? !ToText(cx, value, &filter.text)
                                                                       : !value->NumberValue(context).To(&filter.number)) {
                return false;
            }
            filters.push_back(std::move(filter));
        }
    }

    if (!args.get(1)->IsUndefined()) {
        if (!args[1]->Int32Value(cx->GetCurrentContext()).To(&sort.column)) {
            return false;
        }
        if (sort.column >= static_cast<int32_t>(m_Table.columns())) {
            JSUtils::ReportError(cx, "DataTable: no such column");
            return false;
        }
        sort.descending = args.get(2)->BooleanValue(cx);
    }

    std::vector<uint32_t> rows          = m_Table.query(filters, sort);
    v8::Local<v8::ArrayBuffer> buffer   = v8::ArrayBuffer::New(cx, rows.size() * sizeof(uint32_t));
    v8::Local<v8::Uint32Array> selected = v8::Uint32Array::New(buffer, 0, rows.size());

    if (!rows.empty()) {
        memcpy(buffer->Data(), rows.data(), rows.size() * sizeof(uint32_t));
    }
    args.rval().setObject(selected);

    return true;
}

/* summary(column[, rows]) : [count, sum, min, max] */
bool JSDataTable::JS_summary(v8::Isolate *cx, JSCallArgs &args)
{
    uint32_t column = 0;
    std::vector<uint32_t> rows;
    bool all = args.get(1)->IsNullOrUndefined();

    if (!this->columnOf(cx, args[0], &column, false) || (!all && !this->rowsOf(cx, args[1], &rows))) {
        return false;
    }

    DataTable::Summary summary = m_Table.summary(column, all ? nullptr : &rows);
    v8::Local<v8::Value> values[] = { v8::Number::New(cx, summary.count), v8::Number::New(cx, summary.sum),
                                      v8::Number::New(cx, summary.min), v8::Number::New(cx, summary.max) };

    args.rval().setObject(v8::Array::New(cx, values, 4));

    return true;
}

bool JSDataTable::JSGetter_length(v8::Isolate *cx, JSRval vp)
{
    vp.setNumber(static_cast<double>(m_Table.length()));

    return true;
}
// }}}

// {{{ Registration
JSFunctionSpec *JSDataTable::ListMethods()
{
    static JSFunctionSpec funcs[] = {
        CLASSMAPPER_FN(JSDataTable, setLength, 1),
        CLASSMAPPER_FN(JSDataTable, changed, 1),
        CLASSMAPPER_FN(JSDataTable, text, 2),
        CLASSMAPPER_FN(JSDataTable, setText, 3),
        CLASSMAPPER_FN(JSDataTable, setTexts, 3),
        CLASSMAPPER_FN(JSDataTable, keep, 1),
        CLASSMAPPER_FN(JSDataTable, query, 0),
        CLASSMAPPER_FN(JSDataTable, summary, 1),
        JS_FS_END
    };

    return funcs;
}

JSPropertySpec *JSDataTable::ListProperties()
{
    static JSPropertySpec props[] = { CLASSMAPPER_PROP_G(JSDataTable, length), JS_PS_END };

    return props;
}

void JSDataTable::RegisterObject(v8::Isolate *cx)
{
    JSDataTable::ExposeClass(cx, "DataTable");
}
// }}}

} // namespace Binding
} // namespace Nidium
