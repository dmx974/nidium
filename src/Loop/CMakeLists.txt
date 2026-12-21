# Copyright 2016 Nidium Inc. All rights reserved.
# Use of this source code is governed by a MIT license
# that can be found in the LICENSE file.

# The event loop of nidium and its network layer (nidiumloop) : timers, sockets, TLS
# (OpenSSL), DNS (c-ares), WebSocket frames, and the containers they use. The code
# comes from the network library of 2016 that nidium had as a git submodule until
# December 2026 (MIT, see LICENSE).
#
# On Windows the events are polled by wepoll (third-party/wepoll, patched : see
# its README), on macOS by kqueue and on Linux by epoll.

add_library(nidiumloop STATIC
    nl_buffer.c
    nl_dns.c
    nl_event_epoll.c
    nl_event_kqueue.c
    nl_event_wepoll.c
    nl_events.c
    nl_events_loop.c
    nl_hash.c
    nl_log.c
    nl_netlib.c
    nl_pool.c
    nl_port_windows.c
    nl_socket.c
    nl_ssl.c
    nl_timers_next.c
    nl_websocket.c)
target_include_directories(nidiumloop PUBLIC ${CMAKE_CURRENT_SOURCE_DIR})
target_compile_definitions(nidiumloop PUBLIC
    # Only the current API of OpenSSL
    OPENSSL_NO_DEPRECATED
    CARES_STATICLIB
    FD_SETSIZE=2048
    _GNU_SOURCE)
target_link_libraries(nidiumloop
    PUBLIC dep::c-ares dep::zlib dep::openssl dep::lz4
    PRIVATE nidium-options)
if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
    target_link_libraries(nidiumloop PUBLIC -lm -lrt -lpthread)
endif()
if(APPLE)
    # The certificates of servers are checked by the system (nl_ssl.c : SecTrust)
    target_link_libraries(nidiumloop PUBLIC "-framework Security" "-framework CoreFoundation")
endif()
if(WIN32)
    set(wepoll ${CMAKE_SOURCE_DIR}/third-party/wepoll)
    target_sources(nidiumloop PRIVATE ${wepoll}/wepoll.c)
    target_include_directories(nidiumloop PUBLIC ${wepoll})
    target_compile_definitions(nidiumloop PUBLIC
        # open(), strerror()... : what POSIX names, without the warnings
        _CRT_SECURE_NO_WARNINGS _CRT_NONSTDC_NO_DEPRECATE _WINSOCK_DEPRECATED_NO_WARNINGS)
    target_link_libraries(nidiumloop PUBLIC ws2_32 winmm bcrypt iphlpapi)
endif()

if(NIDIUM_UNIT_TESTS)
    add_executable(network-unittests
        tests/unittest_0.cpp
        tests/unittest_common.cpp
        tests/unittest_buffer.cpp
        tests/unittest_pool.cpp
        tests/unittest_hash.cpp
        tests/unittest_netlib.cpp
        tests/unittest_events.cpp
        tests/unittest_timersng.cpp
        tests/unittest_socket.cpp
        tests/unittest_dns.cpp
        tests/unittest_ssl.cpp
        tests/unittest_websocket.cpp
        tests/unittest_log.cpp)
    target_compile_features(network-unittests PRIVATE cxx_std_17)
    target_link_libraries(network-unittests PRIVATE nidiumloop dep::gtest)
endif()
