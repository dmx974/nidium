/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Core/DataTable.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <limits>

#include "Core/Parallel.h"

namespace Nidium {
namespace Core {

namespace {

/* Under this many rows a thread costs more than what it takes */
const uint32_t kRowsPerPart = 16384;

/* Cuts |count| things between the threads : work(part, from, to) */
template <typename F>
int EachPart(uint32_t count, F &&work)
{
    int parts = std::clamp<int>(static_cast<int>(count / kRowsPerPart), 1, Parallel::Threads() * 4);

    Parallel::Run(parts, [&](int part) {
        work(part, static_cast<uint32_t>(static_cast<uint64_t>(count) * part / parts),
             static_cast<uint32_t>(static_cast<uint64_t>(count) * (part + 1) / parts));
    });

    return parts;
}

/* A number whose order as an integer is the one of the numbers, what isn't a number after them all */
uint64_t KeyOf(double value)
{
    uint64_t bits;

    if (std::isnan(value)) {
        return std::numeric_limits<uint64_t>::max();
    }
    /* -0 is 0 */
    value += 0.0;
    memcpy(&bits, &value, sizeof(bits));

    return bits >> 63 ? ~bits : bits | (1ull << 63);
}

/* The first bytes of a text, whose order as an integer is the one of the texts */
uint64_t KeyOf(std::string_view text)
{
    uint64_t key = 0;

    for (size_t i = 0; i < 8; i++) {
        key = key << 8 | (i < text.size() ? static_cast<uint8_t>(text[i]) : 0);
    }

    return key;
}

struct Keyed
{
    uint64_t key;
    uint32_t row;
};

/* Sorts parts on several threads, then merges them two by two */
template <typename Before>
void SortKeyed(std::vector<Keyed> &items, Before &&before)
{
    uint32_t count = static_cast<uint32_t>(items.size());
    int parts      = 1;

    while (parts < Parallel::Threads() && count / (parts * 2) >= kRowsPerPart) {
        parts *= 2;
    }

    auto edge = [&](int part) { return static_cast<uint32_t>(static_cast<uint64_t>(count) * part / parts); };

    Parallel::Run(parts, [&](int part) { std::sort(items.begin() + edge(part), items.begin() + edge(part + 1), before); });

    std::vector<Keyed> other(parts > 1 ? count : 0);

    for (int size = 1; size < parts; size *= 2) {
        Parallel::Run(parts / (size * 2), [&](int pair) {
            uint32_t from = edge(pair * size * 2), middle = edge(pair * size * 2 + size), to = edge((pair + 1) * size * 2);

            std::merge(items.begin() + from, items.begin() + middle, items.begin() + middle, items.begin() + to,
                       other.begin() + from, before);
        });
        items.swap(other);
    }
}

template <typename T, typename Compare>
void KeepWhere(const T *values, uint32_t from, uint32_t to, uint8_t *keep, Compare &&compare)
{
    /* No branch : several values are compared at once */
    for (uint32_t row = from; row < to; row++) {
        keep[row] &= static_cast<uint8_t>(compare(values[row]));
    }
}

template <typename T>
void KeepNumbers(const T *values, uint32_t from, uint32_t to, uint8_t *keep, DataTable::Test test, double than)
{
    switch (test) {
        case DataTable::kTest_Equal:
            return KeepWhere(values, from, to, keep, [than](T value) { return static_cast<double>(value) == than; });
        case DataTable::kTest_Different:
            return KeepWhere(values, from, to, keep, [than](T value) { return static_cast<double>(value) != than; });
        case DataTable::kTest_Less:
            return KeepWhere(values, from, to, keep, [than](T value) { return static_cast<double>(value) < than; });
        case DataTable::kTest_LessOrEqual:
            return KeepWhere(values, from, to, keep, [than](T value) { return static_cast<double>(value) <= than; });
        case DataTable::kTest_Greater:
            return KeepWhere(values, from, to, keep, [than](T value) { return static_cast<double>(value) > than; });
        case DataTable::kTest_GreaterOrEqual:
            return KeepWhere(values, from, to, keep, [than](T value) { return static_cast<double>(value) >= than; });
        case DataTable::kTest_Contains:
        case DataTable::kTest_StartsWith:
            /* A number contains nothing */
            memset(keep + from, 0, to - from);
            return;
    }
}

} // namespace

// {{{ The texts
std::string FoldCase(std::string_view text)
{
    std::string out(text);

    for (size_t i = 0; i < out.size(); i++) {
        uint8_t byte = static_cast<uint8_t>(out[i]);

        if (byte < 0x80) {
            if (byte >= 'A' && byte <= 'Z') {
                out[i] = static_cast<char>(byte + 32);
            }
            continue;
        }
        if (byte < 0xC3 || byte > 0xD0 || i + 1 >= out.size()) {
            continue;
        }

        /* Two bytes that stay two bytes : a text and its folded one have the same places */
        uint32_t code = (byte & 0x1Fu) << 6 | (static_cast<uint8_t>(out[i + 1]) & 0x3Fu);

        if ((code >= 0xC0 && code <= 0xDE && code != 0xD7) || (code >= 0x391 && code <= 0x3A9) || (code >= 0x410 && code <= 0x42F)) {
            code += 32;
        } else if (code >= 0x400 && code <= 0x40F) {
            code += 80;
        }
        out[i]     = static_cast<char>(0xC0 | code >> 6);
        out[i + 1] = static_cast<char>(0x80 | (code & 0x3F));
        i++;
    }

    return out;
}

void DataTable::setText(uint32_t column, uint32_t row, std::string_view text)
{
    Column &c = m_Columns[column];
    Text &now = c.texts[row];

    if (std::string_view(c.bytes).substr(now.at, now.length) == text) {
        return;
    }

    c.lost += now.length;
    now = { c.bytes.size(), static_cast<uint32_t>(text.size()) };
    c.bytes.append(text);
    if (c.isFolded) {
        c.folded.append(FoldCase(text));
    }
    if (c.lost > 65536 && c.lost > c.bytes.size() / 2) {
        this->pack(c);
    }
    this->changed(column);
}

std::string_view DataTable::text(uint32_t column, uint32_t row) const
{
    const Column &c = m_Columns[column];

    return std::string_view(c.bytes).substr(c.texts[row].at, c.texts[row].length);
}

/* The bytes nobody has go */
void DataTable::pack(Column &column)
{
    std::string bytes;

    bytes.reserve(column.bytes.size() - column.lost);
    for (Text &text : column.texts) {
        size_t at = bytes.size();

        bytes.append(column.bytes, text.at, text.length);
        text.at = at;
    }
    column.bytes    = std::move(bytes);
    column.folded   = std::string();
    column.isFolded = false;
    column.lost     = 0;
}

void DataTable::fold(Column &column)
{
    if (!column.isFolded) {
        column.folded   = FoldCase(column.bytes);
        column.isFolded = true;
    }
}
// }}}

// {{{ The rows
DataTable::DataTable(const std::vector<Type> &types)
{
    for (Type type : types) {
        m_Columns.emplace_back().type = type;
    }
}

size_t DataTable::SizeOf(Type type)
{
    switch (type) {
        case kType_Number:
            return sizeof(double);
        case kType_Float:
            return sizeof(float);
        case kType_Int:
            return sizeof(int32_t);
        case kType_Bool:
            return sizeof(uint8_t);
        case kType_Text:
            break;
    }

    return 0;
}

void DataTable::setLength(uint32_t length)
{
    for (uint32_t i = 0; i < m_Columns.size(); i++) {
        Column &column = m_Columns[i];

        if (column.type == kType_Text) {
            for (uint32_t row = length; row < column.texts.size(); row++) {
                column.lost += column.texts[row].length;
            }
            column.texts.resize(length);
        }
        this->changed(i);
    }
    m_Length = length;
}

void DataTable::setMemory(uint32_t column, void *memory)
{
    m_Columns[column].memory = memory;
}

void DataTable::changed(uint32_t column)
{
    for (std::vector<uint32_t> &order : m_Columns[column].orders) {
        order.clear();
    }
}

void DataTable::keep(std::span<const uint32_t> rows)
{
    for (uint32_t i = 0; i < m_Columns.size(); i++) {
        Column &column = m_Columns[i];

        if (column.type == kType_Text) {
            size_t left = 0;

            for (size_t to = 0; to < rows.size(); to++) {
                column.texts[to] = column.texts[rows[to]];
                left += column.texts[to].length;
            }
            column.texts.resize(rows.size());
            column.lost = column.bytes.size() - left;
            if (column.lost > 65536 && column.lost > column.bytes.size() / 2) {
                this->pack(column);
            }
        } else {
            size_t size   = SizeOf(column.type);
            uint8_t *data = static_cast<uint8_t *>(column.memory);

            for (size_t to = 0; to < rows.size(); to++) {
                memmove(data + to * size, data + rows[to] * size, size);
            }
        }
        this->changed(i);
    }
    m_Length = static_cast<uint32_t>(rows.size());
}

double DataTable::number(const Column &column, uint32_t row) const
{
    switch (column.type) {
        case kType_Number:
            return static_cast<const double *>(column.memory)[row];
        case kType_Float:
            return static_cast<const float *>(column.memory)[row];
        case kType_Int:
            return static_cast<const int32_t *>(column.memory)[row];
        case kType_Bool:
            return static_cast<const uint8_t *>(column.memory)[row];
        case kType_Text:
            break;
    }

    return std::numeric_limits<double>::quiet_NaN();
}
// }}}

// {{{ The questions
const std::vector<uint32_t> &DataTable::order(uint32_t index, bool descending)
{
    Column &column               = m_Columns[index];
    std::vector<uint32_t> &order = column.orders[descending];

    if (order.size() == m_Length) {
        return order;
    }

    std::vector<Keyed> items(m_Length);
    bool isText = column.type == kType_Text;

    if (isText) {
        this->fold(column);
    }

    auto folded = [&column](uint32_t row) {
        return std::string_view(column.folded).substr(column.texts[row].at, column.texts[row].length);
    };

    EachPart(m_Length, [&](int, uint32_t from, uint32_t to) {
        for (uint32_t row = from; row < to; row++) {
            uint64_t key = isText ? KeyOf(folded(row)) : KeyOf(this->number(column, row));

            /* What isn't a number is last both ways */
            items[row] = { descending && (isText || key != std::numeric_limits<uint64_t>::max()) ? ~key : key, row };
        }
    });

    /* Rows that are equal keep their order both ways */
    if (isText) {
        SortKeyed(items, [&](const Keyed &a, const Keyed &b) {
            if (a.key != b.key) {
                return a.key < b.key;
            }

            int compared = folded(a.row).compare(folded(b.row));

            return compared != 0 ? (compared < 0) != descending : a.row < b.row;
        });
    } else {
        SortKeyed(items, [](const Keyed &a, const Keyed &b) { return a.key != b.key ? a.key < b.key : a.row < b.row; });
    }

    order.resize(m_Length);
    EachPart(m_Length, [&](int, uint32_t from, uint32_t to) {
        for (uint32_t i = from; i < to; i++) {
            order[i] = items[i].row;
        }
    });

    return order;
}

void DataTable::match(const Filter &filter, uint32_t from, uint32_t to, uint8_t *keep) const
{
    const Column &column = m_Columns[filter.column];

    switch (column.type) {
        case kType_Number:
            return KeepNumbers(static_cast<const double *>(column.memory), from, to, keep, filter.test, filter.number);
        case kType_Float:
            /* 0.1 is the float the column has of it */
            return KeepNumbers(static_cast<const float *>(column.memory), from, to, keep, filter.test,
                               static_cast<float>(filter.number));
        case kType_Int:
            return KeepNumbers(static_cast<const int32_t *>(column.memory), from, to, keep, filter.test, filter.number);
        case kType_Bool:
            return KeepNumbers(static_cast<const uint8_t *>(column.memory), from, to, keep, filter.test, filter.number);
        case kType_Text:
            break;
    }

    bool folded = filter.test != kTest_Equal && filter.test != kTest_Different;
    const std::string &bytes = folded ? column.folded : column.bytes;
    std::string_view wanted  = filter.text;

    for (uint32_t row = from; row < to; row++) {
        if (!keep[row]) {
            continue;
        }

        std::string_view text(bytes.data() + column.texts[row].at, column.texts[row].length);
        bool kept = false;

        switch (filter.test) {
            case kTest_Equal:
                kept = text == wanted;
                break;
            case kTest_Different:
                kept = text != wanted;
                break;
            case kTest_Less:
                kept = text < wanted;
                break;
            case kTest_LessOrEqual:
                kept = text <= wanted;
                break;
            case kTest_Greater:
                kept = text > wanted;
                break;
            case kTest_GreaterOrEqual:
                kept = text >= wanted;
                break;
            case kTest_Contains:
                kept = text.find(wanted) != std::string_view::npos;
                break;
            case kTest_StartsWith:
                kept = text.starts_with(wanted);
                break;
        }
        keep[row] = kept;
    }
}

std::vector<uint32_t> DataTable::query(const std::vector<Filter> &asked, Sort sort)
{
    const std::vector<uint32_t> *order = sort.column >= 0 ? &this->order(sort.column, sort.descending) : nullptr;
    std::vector<uint32_t> rows;

    if (asked.empty()) {
        if (order) {
            return *order;
        }
        rows.resize(m_Length);
        for (uint32_t row = 0; row < m_Length; row++) {
            rows[row] = row;
        }
        return rows;
    }

    /* The numbers first : the texts are only read for what is left */
    std::vector<Filter> filters = asked;

    std::stable_partition(filters.begin(), filters.end(),
                          [this](const Filter &filter) { return m_Columns[filter.column].type != kType_Text; });
    for (Filter &filter : filters) {
        if (m_Columns[filter.column].type == kType_Text && filter.test != kTest_Equal && filter.test != kTest_Different) {
            this->fold(m_Columns[filter.column]);
            filter.text = FoldCase(filter.text);
        }
    }

    std::vector<uint8_t> keep(m_Length, 1);
    std::vector<uint32_t> counts(Parallel::Threads() * 4 + 1, 0);

    EachPart(m_Length, [&](int, uint32_t from, uint32_t to) {
        for (const Filter &filter : filters) {
            this->match(filter, from, to, keep.data());
        }
    });

    /* How many each part has, then each one writes its own where they go */
    auto rowAt = [order](uint32_t i) { return order ? (*order)[i] : i; };
    int parts  = EachPart(m_Length, [&](int part, uint32_t from, uint32_t to) {
        uint32_t count = 0;

        for (uint32_t i = from; i < to; i++) {
            count += keep[rowAt(i)];
        }
        counts[part + 1] = count;
    });

    for (int part = 0; part < parts; part++) {
        counts[part + 1] += counts[part];
    }
    rows.resize(counts[parts]);
    EachPart(m_Length, [&](int part, uint32_t from, uint32_t to) {
        uint32_t at = counts[part];

        for (uint32_t i = from; i < to; i++) {
            uint32_t row = rowAt(i);

            if (keep[row]) {
                rows[at++] = row;
            }
        }
    });

    return rows;
}

DataTable::Summary DataTable::summary(uint32_t index, const std::vector<uint32_t> *rows) const
{
    const Column &column = m_Columns[index];
    uint32_t count       = rows ? static_cast<uint32_t>(rows->size()) : m_Length;
    std::vector<Summary> found(Parallel::Threads() * 4);

    int parts = EachPart(count, [&](int part, uint32_t from, uint32_t to) {
        Summary summary;

        for (uint32_t i = from; i < to; i++) {
            double value = this->number(column, rows ? (*rows)[i] : i);

            if (std::isnan(value)) {
                continue;
            }
            summary.min = summary.count ? std::min(summary.min, value) : value;
            summary.max = summary.count ? std::max(summary.max, value) : value;
            summary.sum += value;
            summary.count++;
        }
        found[part] = summary;
    });

    Summary all;

    for (int part = 0; part < parts; part++) {
        const Summary &one = found[part];

        if (one.count) {
            all.min = all.count ? std::min(all.min, one.min) : one.min;
            all.max = all.count ? std::max(all.max, one.max) : one.max;
            all.sum += one.sum;
            all.count += one.count;
        }
    }

    return all;
}
// }}}

} // namespace Core
} // namespace Nidium
