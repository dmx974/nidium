/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef binding_jsdatatable_h__
#define binding_jsdatatable_h__

#include <memory>
#include <vector>

#include "Binding/ClassMapper.h"
#include "Core/DataTable.h"

namespace Nidium {
namespace Binding {

/*
    DataTable : the columns of Core::DataTable for JS, which is what the tables of src/Embed/lib/Table.js are made of
    (applications use these). Columns, tests and types are numbers here.

    The memory of a column of numbers is the one of a typed array, shared : JS reads and writes a value at the price of
    an array, and says once that the column changed.
*/
class JSDataTable : public ClassMapper<JSDataTable>
{
public:
    explicit JSDataTable(const std::vector<Core::DataTable::Type> &types) : m_Table(types), m_Stores(types.size())
    {
    }

    static JSDataTable *Constructor(v8::Isolate *cx, JSCallArgs &args, v8::Local<v8::Object> obj);
    static void RegisterObject(v8::Isolate *cx);
    static JSFunctionSpec *ListMethods();
    static JSPropertySpec *ListProperties();

protected:
    NIDIUM_DECL_JSCALL(setLength);
    NIDIUM_DECL_JSCALL(changed);
    NIDIUM_DECL_JSCALL(text);
    NIDIUM_DECL_JSCALL(setText);
    NIDIUM_DECL_JSCALL(setTexts);
    NIDIUM_DECL_JSCALL(keep);
    NIDIUM_DECL_JSCALL(query);
    NIDIUM_DECL_JSCALL(summary);

    NIDIUM_DECL_JSGETTER(length);

private:
    Core::DataTable m_Table;
    /* What keeps the memory of each column, and how many rows it has room for */
    struct Store
    {
        std::shared_ptr<v8::BackingStore> store;
        size_t rows = 0;
    };
    std::vector<Store> m_Stores;

    bool columnOf(v8::Isolate *cx, v8::Local<v8::Value> value, uint32_t *column, bool isText);
    bool cellOf(v8::Isolate *cx, JSCallArgs &args, uint32_t *column, uint32_t *row);
    bool rowsOf(v8::Isolate *cx, v8::Local<v8::Value> value, std::vector<uint32_t> *rows);
};

} // namespace Binding
} // namespace Nidium

#endif
