/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "unittest.h"

#include <algorithm>
#include <cmath>
#include <random>
#include <string>
#include <vector>

#include "Core/DataTable.h"

using Nidium::Core::DataTable;
using Nidium::Core::FoldCase;

TEST(DataTable, FoldCase)
{
    EXPECT_EQ(FoldCase("Hello WORLD 12"), "hello world 12");
    EXPECT_EQ(FoldCase("\xC3\x89T\xC3\x89 \xC3\x97"), "\xC3\xA9t\xC3\xA9 \xC3\x97");
    EXPECT_EQ(FoldCase("\xCE\xA9 \xD0\x96 \xD0\x81"), "\xCF\x89 \xD0\xB6 \xD1\x91");
    /* Cut in the middle of a letter, and an emoji : left as they are */
    EXPECT_EQ(FoldCase("A\xC3"), "a\xC3");
    EXPECT_EQ(FoldCase("\xF0\x9F\x98\x80"), "\xF0\x9F\x98\x80");
}

/* What the threads make of 100 000 rows is what a loop does, while the rows change */
TEST(DataTable, QueriesAreTheOnesOfALoop)
{
    struct Row
    {
        double price;
        int32_t stock;
        std::string title;
    };

    std::mt19937 random(5);
    std::vector<Row> rows;
    const char *words[] = { "Steel", "oak", "Amber", "nova", "Delta" };
    DataTable table({ DataTable::kType_Number, DataTable::kType_Int, DataTable::kType_Text });
    std::vector<double> prices;
    std::vector<int32_t> stocks;

    auto give = [&]() {
        prices.clear();
        stocks.clear();
        for (const Row &row : rows) {
            prices.push_back(row.price);
            stocks.push_back(row.stock);
        }
        table.setMemory(0, prices.data());
        table.setMemory(1, stocks.data());
        table.changed(0);
        table.changed(1);
    };

    for (int i = 0; i < 100000; i++) {
        double price = random() % 50 == 0 ? std::nan("") : static_cast<double>(random() % 2000) / 10 - 50;

        rows.push_back({ price, static_cast<int32_t>(random() % 20) - 5,
                         std::string(words[random() % 5]) + " " + words[random() % 5] + std::to_string(random() % 100) });
    }
    table.setLength(static_cast<uint32_t>(rows.size()));
    give();
    for (uint32_t i = 0; i < rows.size(); i++) {
        table.setText(2, i, rows[i].title);
    }

    for (int round = 0; round < 12; round++) {
        double most        = static_cast<double>(random() % 200) - 50;
        std::string wanted = std::string(words[random() % 5]) + std::to_string(random() % 10);
        int column         = static_cast<int>(random() % 4) - 1;
        bool descending    = random() % 2;
        bool searches      = random() % 2;
        std::vector<uint32_t> expected;

        for (uint32_t i = 0; i < rows.size(); i++) {
            if (rows[i].price < most && rows[i].stock != 3
                && (!searches || FoldCase(rows[i].title).find(FoldCase(wanted)) != std::string::npos)) {
                expected.push_back(i);
            }
        }
        std::stable_sort(expected.begin(), expected.end(), [&](uint32_t a, uint32_t b) {
            if (descending) {
                std::swap(a, b);
            }
            return column == 0 ? rows[a].price < rows[b].price
                   : column == 1 ? rows[a].stock < rows[b].stock
                   : column == 2 && FoldCase(rows[a].title) < FoldCase(rows[b].title);
        });

        std::vector<DataTable::Filter> filters = { { 0, DataTable::kTest_Less, most, "" }, { 1, DataTable::kTest_Different, 3, "" } };

        if (searches) {
            filters.insert(filters.begin(), { 2, DataTable::kTest_Contains, 0, wanted });
        }
        ASSERT_EQ(table.query(filters, { column, descending }), expected) << "round " << round;

        double sum = 0;

        for (uint32_t row : expected) {
            sum += rows[row].stock;
        }

        DataTable::Summary summary = table.summary(1, &expected);

        EXPECT_EQ(summary.count, static_cast<double>(expected.size()));
        EXPECT_EQ(summary.sum, sum);

        /* Rows go, texts change */
        std::vector<uint32_t> left;
        std::vector<Row> next;

        for (uint32_t i = 0; i < rows.size(); i++) {
            if (random() % 10) {
                left.push_back(i);
                next.push_back(rows[i]);
            }
        }
        table.keep(left);
        rows = next;
        give();
        for (int i = 0; i < 3000; i++) {
            uint32_t row = random() % rows.size();

            rows[row].title = std::string(words[random() % 5]) + " changed";
            table.setText(2, row, rows[row].title);
        }
        ASSERT_EQ(table.length(), rows.size());
        ASSERT_EQ(table.text(2, 7), rows[7].title);
    }
}

TEST(DataTable, WhatIsNotANumberIsLast)
{
    double values[] = { 2, std::nan(""), -1, 0, -0.0, 2 };
    DataTable table({ DataTable::kType_Number });

    table.setLength(6);
    table.setMemory(0, values);
    EXPECT_EQ(table.query({}, { 0, false }), (std::vector<uint32_t>{ 2, 3, 4, 0, 5, 1 }));
    EXPECT_EQ(table.query({}, { 0, true }), (std::vector<uint32_t>{ 0, 5, 3, 4, 2, 1 }));
    EXPECT_EQ(table.summary(0, nullptr).count, 5);
    EXPECT_EQ(table.summary(0, nullptr).min, -1);

    DataTable none({ DataTable::kType_Text });

    EXPECT_TRUE(none.query({ { 0, DataTable::kTest_Contains, 0, "a" } }, { 0, false }).empty());
}
