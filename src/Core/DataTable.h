/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef core_datatable_h__
#define core_datatable_h__

#include <cstdint>
#include <memory>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace Nidium {
namespace Core {

/*
    Rows of a few values each, kept by columns : what a store has a lot of (tracks, products, messages). A column is
    one block of memory, so going through a million values reads nothing else, and several threads share the work
    (Core::Parallel).

    The memory of the numbers is given by who makes the table (setMemory()), who reads and writes it as it wants and
    tells it (changed()). The texts are here, in UTF-8.

    query() gives the rows that match, in the order asked. The order of a column is worked out once and kept until
    the column changes : another filter over the same order sorts nothing.
*/
class DataTable
{
public:
    enum Type : uint8_t
    {
        kType_Number,   /* double */
        kType_Float,    /* float */
        kType_Int,      /* int32_t */
        kType_Bool,     /* uint8_t */
        kType_Text
    };

    enum Test : uint8_t
    {
        kTest_Equal,
        kTest_Different,
        kTest_Less,
        kTest_LessOrEqual,
        kTest_Greater,
        kTest_GreaterOrEqual,
        kTest_Contains,     /* Texts only, as the next one : whatever the case is */
        kTest_StartsWith
    };

    struct Filter
    {
        uint32_t column = 0;
        Test test       = kTest_Equal;
        double number   = 0;
        std::string text;
    };

    struct Sort
    {
        int32_t column = -1;    /* -1 : the order of the rows */
        bool descending = false;
    };

    struct Summary
    {
        double count = 0, sum = 0, min = 0, max = 0;
    };

    explicit DataTable(const std::vector<Type> &types);

    static size_t SizeOf(Type type);

    uint32_t length() const
    {
        return m_Length;
    }

    size_t columns() const
    {
        return m_Columns.size();
    }

    Type typeOf(uint32_t column) const
    {
        return m_Columns[column].type;
    }

    /* More rows (empty texts, the numbers are the ones of the memory that is given), or less */
    void setLength(uint32_t length);
    /* Where the numbers of a column are : room for length() of them, good until another memory is given */
    void setMemory(uint32_t column, void *memory);
    /* Something was written in the column */
    void changed(uint32_t column);

    void setText(uint32_t column, uint32_t row, std::string_view text);
    std::string_view text(uint32_t column, uint32_t row) const;

    /* The rows that are kept, in order : the others go. The numbers are moved too */
    void keep(std::span<const uint32_t> rows);

    /* Every filter is true for the rows that are given */
    std::vector<uint32_t> query(const std::vector<Filter> &filters, Sort sort);
    /* Of the numbers of |rows|, or of all of them. What isn't a number is left out */
    Summary summary(uint32_t column, const std::vector<uint32_t> *rows) const;

private:
    struct Text
    {
        uint64_t at     = 0;
        uint32_t length = 0;
    };

    struct Column
    {
        Type type    = kType_Number;
        void *memory = nullptr;
        /* The texts one after the other, and where each one is. |folded| is them without their case, once needed */
        std::string bytes, folded;
        std::vector<Text> texts;
        size_t lost  = 0;       /* Bytes nobody has anymore */
        bool isFolded = false;
        /* The rows in the order of the column, up and down : empty until it's asked */
        std::vector<uint32_t> orders[2];
    };

    std::vector<Column> m_Columns;
    uint32_t m_Length = 0;

    double number(const Column &column, uint32_t row) const;
    void fold(Column &column);
    void pack(Column &column);
    const std::vector<uint32_t> &order(uint32_t column, bool descending);
    void match(const Filter &filter, uint32_t from, uint32_t to, uint8_t *keep) const;
};

/* |text| in lower case : ASCII, and the letters of Latin-1, Greek and Cyrillic that have theirs next to them */
std::string FoldCase(std::string_view text);

} // namespace Core
} // namespace Nidium

#endif
