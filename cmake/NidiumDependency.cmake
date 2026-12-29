# Copyright 2016 Nidium Inc. All rights reserved.
# Use of this source code is governed by a MIT license
# that can be found in the LICENSE file.

# The dependencies of nidium are downloaded and built while cmake configures the
# project, in NIDIUM_DEPS_DIR. This directory doesn't depend on the build directory :
# it can be shared by several of them, kept when one is removed, or cached.
#
#   nidium_dependency(<name>
#       [VERSION <version>]
#       URL <url>... SHA256 <hash>   An archive, with the other places where it can be
#                                    downloaded. The directory at its root is stripped.
#       FETCH <command>...           Or the shell commands that get the sources,
#                                    executed in the empty directory of the dependency.
#       [FETCH_WATCH <file>...]      Files of nidium used by FETCH
#       [PATCHES <file>...]          Applied with "patch -p1"
#       [BUILD <command>...]         Shell commands
#       [BUILD_DIR <dir>]            Where they are executed, relative to the sources
#       [ENV <VAR=value>...]         Added to the ones of NIDIUM_DEPS_ENV
#       [DEPENDS <name>...]          Dependencies used by BUILD
#       [WATCH <file|dir>...]        Files of nidium used by BUILD
#       [VARIANT <variant>]          Several variants of a build can be kept
#       [INCLUDES <dir>...]          What nidium uses, relative to the sources
#       [LIBRARIES <file>...]
#       [FILES <file>...]
#       [LINK <item>...])            What must be linked with the libraries
#
# The sources are in ${NIDIUM_DEPS_DIR}/<name>, and the target dep::<name> has the
# include directories and the libraries.
#
# A dependency is only fetched again when its description (or a patch) changed, and
# built again when it was fetched again, or when a command, a dependency or a watched
# file changed. Nothing is done otherwise : nothing is downloaded once the dependencies
# are built.

include_guard(GLOBAL)

set(NIDIUM_DEPS_DIR "${CMAKE_SOURCE_DIR}/build/deps" CACHE PATH
    "Where the dependencies are downloaded and built")
get_filename_component(NIDIUM_DEPS_DIR "${NIDIUM_DEPS_DIR}" ABSOLUTE BASE_DIR "${CMAKE_SOURCE_DIR}")

# The stamps have the paths of the checkout that built the dependencies : another one
# (a git worktree) given the same directory would fetch and build them again there, and
# remove what the first one has. With this option what is built in the directory is used
# as it is, whatever its stamp says, and only what isn't there yet is fetched and built.
option(NIDIUM_DEPS_FROZEN "Use the dependencies another checkout built in NIDIUM_DEPS_DIR as they are" OFF)

# What is tried here without touching what the others use : these are fetched and built in the
# build directory, as this checkout describes them, whatever NIDIUM_DEPS_DIR and NIDIUM_DEPS_FROZEN
# say. Only for a dependency whose commands don't name its directory in NIDIUM_DEPS_DIR (yoga).
set(NIDIUM_DEPS_OWN "" CACHE STRING "Dependencies this build has for itself, in <build>/own-deps")

# The shell that executes the commands of the dependencies. On Windows : the bash of
# MozillaBuild (needed by SpiderMonkey anyway), with the PATH of Windows behind its
# own (clang-cl, link.exe, perl...), see tools/windows/devenv.cmd.
if(WIN32)
    if(NOT DEFINED ENV{MOZILLABUILD} OR NOT EXISTS "$ENV{MOZILLABUILD}/msys2/usr/bin/bash.exe")
        message(FATAL_ERROR "MozillaBuild not found : run cmake from the environment of "
            "tools\\windows\\devenv.cmd (MOZILLABUILD=$ENV{MOZILLABUILD})")
    endif()
    file(TO_CMAKE_PATH "$ENV{MOZILLABUILD}" mozillabuild)
    set(NIDIUM_SHELL "${CMAKE_COMMAND}" -E env MSYSTEM=MSYS MSYS2_PATH_TYPE=inherit
        CHERE_INVOKING=1 "${mozillabuild}/msys2/usr/bin/bash.exe" -l)
else()
    set(NIDIUM_SHELL sh)
endif()

include(ProcessorCount)
ProcessorCount(NIDIUM_JOBS)
if(NIDIUM_JOBS EQUAL 0)
    set(NIDIUM_JOBS 4)
endif()
# How many compilers a dependency is built with, for a machine that does something else meanwhile
if(NIDIUM_DEPS_JOBS)
    set(NIDIUM_JOBS ${NIDIUM_DEPS_JOBS})
endif()

function(_nidium_dep_hash_files out)
    set(hashes "")
    foreach(path ${ARGN})
        if(IS_DIRECTORY "${path}")
            file(GLOB_RECURSE files LIST_DIRECTORIES false "${path}/*")
            list(SORT files)
        elseif(EXISTS "${path}")
            set(files "${path}")
        else()
            message(FATAL_ERROR "${path} doesn't exist")
        endif()
        foreach(file ${files})
            file(SHA256 "${file}" hash)
            # Any change of the file (even of the content of the working tree it is
            # in) must be seen, so the content is used rather than the date
            list(APPEND hashes "${hash}")
            set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${file}")
        endforeach()
    endforeach()
    set(${out} "${hashes}" PARENT_SCOPE)
endfunction()

function(_nidium_dep_fail label log)
    set(tail "")
    if(EXISTS "${log}")
        file(STRINGS "${log}" lines)
        list(LENGTH lines count)
        if(count GREATER 40)
            math(EXPR first "${count} - 40")
            list(SUBLIST lines ${first} 40 lines)
        endif()
        list(JOIN lines "\n  " tail)
    endif()
    message(FATAL_ERROR "${label} failed, see ${log}\n  ${tail}\n")
endfunction()

# Execute shell commands in a directory, the output goes in a log
function(_nidium_dep_run label dir script log)
    set(content "set -e\n")
    foreach(var ${NIDIUM_DEPS_ENV} ${DEP_ENV})
        string(REGEX MATCH "^([^=]+)=(.*)$" _ "${var}")
        string(APPEND content "export ${CMAKE_MATCH_1}='${CMAKE_MATCH_2}'\n")
    endforeach()
    string(APPEND content "cd '${dir}'\n")
    foreach(command ${ARGN})
        string(APPEND content "${command}\n")
    endforeach()
    file(WRITE "${script}" "${content}")
    file(MAKE_DIRECTORY "${dir}")
    execute_process(COMMAND ${NIDIUM_SHELL} "${script}"
        RESULT_VARIABLE result OUTPUT_FILE "${log}" ERROR_FILE "${log}")
    if(NOT result EQUAL 0)
        _nidium_dep_fail("${label}" "${log}")
    endif()
endfunction()

function(_nidium_dep_download label name archive_var)
    list(GET DEP_URL 0 url)
    get_filename_component(file "${url}" NAME)
    set(archive "${NIDIUM_DEPS_DIR}/.download/${name}-${file}")
    set(${archive_var} "${archive}" PARENT_SCOPE)

    if(EXISTS "${archive}")
        file(SHA256 "${archive}" hash)
        if(hash STREQUAL DEP_SHA256)
            return()
        endif()
    endif()

    set(errors "")
    foreach(url ${DEP_URL})
        message(STATUS "${label}: downloading ${url}")
        file(DOWNLOAD "${url}" "${archive}.part" STATUS status TLS_VERIFY ON INACTIVITY_TIMEOUT 120)
        list(GET status 0 code)
        if(code EQUAL 0)
            file(SHA256 "${archive}.part" hash)
            if(hash STREQUAL DEP_SHA256)
                file(RENAME "${archive}.part" "${archive}")
                return()
            endif()
            string(APPEND errors "\n  ${url}: the SHA-256 is ${hash}, not ${DEP_SHA256}")
        else()
            list(GET status 1 error)
            string(APPEND errors "\n  ${url}: ${error}")
        endif()
        file(REMOVE "${archive}.part")
    endforeach()
    message(FATAL_ERROR "${label}: download failed${errors}\n")
endfunction()

function(_nidium_dep_fetch label name dir)
    set(log "${NIDIUM_DEPS_DIR}/.log/${name}-fetch.log")
    file(REMOVE_RECURSE "${dir}" "${dir}.tmp")

    if(DEP_URL)
        _nidium_dep_download("${label}" ${name} archive)
        file(ARCHIVE_EXTRACT INPUT "${archive}" DESTINATION "${dir}.tmp")
        file(GLOB content "${dir}.tmp/*")
        list(LENGTH content count)
        if(count EQUAL 1 AND IS_DIRECTORY "${content}")
            file(RENAME "${content}" "${dir}")
            file(REMOVE_RECURSE "${dir}.tmp")
        else()
            file(RENAME "${dir}.tmp" "${dir}")
        endif()
    else()
        message(STATUS "${label}: fetching")
        _nidium_dep_run("${label}: fetch" "${dir}"
            "${NIDIUM_DEPS_DIR}/.stamp/${name}-fetch.sh" "${log}" ${DEP_FETCH})
    endif()

    # --binary : the patch of MSYS (Windows) changes CRLF to LF otherwise, and fails on
    # files with CRLF line terminators
    if(WIN32)
        set(patch_options "--binary ")
    else()
        set(patch_options "")
    endif()
    foreach(patch ${DEP_PATCHES})
        execute_process(COMMAND ${NIDIUM_SHELL} -c "patch ${patch_options}-p1 -N -i '${patch}' || (sed -e 's/\\r\$//' rapidxml.hpp > rapidxml.hpp.lf && mv rapidxml.hpp.lf rapidxml.hpp && patch -p1 -N -i '${patch}')" WORKING_DIRECTORY "${dir}"
            RESULT_VARIABLE result OUTPUT_FILE "${log}" ERROR_FILE "${log}")
        if(NOT result EQUAL 0)
            _nidium_dep_fail("${label}: ${patch}" "${log}")
        endif()
    endforeach()
endfunction()

# The target of a dependency, from the arguments of nidium_dependency()
function(_nidium_dep_target name dir)
    add_library(dep::${name} INTERFACE IMPORTED GLOBAL)
    foreach(include ${DEP_INCLUDES})
        target_include_directories(dep::${name} INTERFACE "${dir}/${include}")
    endforeach()
    foreach(library ${DEP_LIBRARIES})
        target_link_libraries(dep::${name} INTERFACE "${dir}/${library}")
    endforeach()
    target_link_libraries(dep::${name} INTERFACE ${DEP_LINK})
endfunction()

function(nidium_dependency name)
    cmake_parse_arguments(PARSE_ARGV 1 DEP "" "VERSION;SHA256;BUILD_DIR;VARIANT"
        "URL;FETCH;FETCH_WATCH;PATCHES;BUILD;ENV;DEPENDS;WATCH;INCLUDES;LIBRARIES;FILES;LINK")
    if(DEP_UNPARSED_ARGUMENTS)
        message(FATAL_ERROR "nidium_dependency(${name}): unknown arguments ${DEP_UNPARSED_ARGUMENTS}")
    endif()
    if((DEP_URL AND NOT DEP_SHA256) OR (NOT DEP_URL AND NOT DEP_FETCH))
        message(FATAL_ERROR "nidium_dependency(${name}): URL and SHA256, or FETCH, are needed")
    endif()

    if(name IN_LIST NIDIUM_DEPS_OWN)
        set(NIDIUM_DEPS_DIR "${CMAKE_BINARY_DIR}/own-deps")
        set(NIDIUM_DEPS_FROZEN OFF)
    endif()

    set(label "${name}")
    if(DEP_VERSION)
        string(APPEND label " ${DEP_VERSION}")
    endif()
    set(dir "${NIDIUM_DEPS_DIR}/${name}")
    set(stamp "${NIDIUM_DEPS_DIR}/.stamp/${name}")
    set(build "${name}")
    if(DEP_VARIANT)
        string(APPEND build "-${DEP_VARIANT}")
    endif()

    if(NIDIUM_DEPS_FROZEN AND IS_DIRECTORY "${dir}" AND EXISTS "${NIDIUM_DEPS_DIR}/.stamp/${build}.build")
        file(READ "${NIDIUM_DEPS_DIR}/.stamp/${build}.build" key)
        set_property(GLOBAL PROPERTY NIDIUM_DEP_KEY_${name} "${key}")
        _nidium_dep_target(${name} "${dir}")
        return()
    endif()

    # Only one cmake at a time in the directory
    file(MAKE_DIRECTORY "${NIDIUM_DEPS_DIR}/.stamp" "${NIDIUM_DEPS_DIR}/.log" "${NIDIUM_DEPS_DIR}/.download")
    file(LOCK "${NIDIUM_DEPS_DIR}" DIRECTORY GUARD FUNCTION TIMEOUT 0 RESULT_VARIABLE locked)
    if(NOT locked EQUAL 0)
        message(STATUS "Waiting for the cmake that is using ${NIDIUM_DEPS_DIR}")
        file(LOCK "${NIDIUM_DEPS_DIR}" DIRECTORY GUARD FUNCTION)
    endif()

    # Fetch
    _nidium_dep_hash_files(hashes ${DEP_PATCHES} ${DEP_FETCH_WATCH})
    string(SHA256 fetch_key "${DEP_URL}|${DEP_SHA256}|${DEP_FETCH}|${hashes}")
    set(current "")
    if(EXISTS "${stamp}.fetch" AND IS_DIRECTORY "${dir}")
        file(READ "${stamp}.fetch" current)
    endif()
    if(NOT current STREQUAL fetch_key)
        file(REMOVE "${stamp}.fetch")
        # What was built goes with the sources : every variant is built again, also when
        # the sources come back as they were (a fetch that was interrupted, another checkout)
        file(GLOB built "${stamp}.build" "${stamp}-*.build")
        if(built)
            file(REMOVE ${built})
        endif()
        _nidium_dep_fetch("${label}" ${name} "${dir}")
        file(WRITE "${stamp}.fetch" "${fetch_key}")
    endif()

    # Build
    set(keys "")
    foreach(dependency ${DEP_DEPENDS})
        get_property(key GLOBAL PROPERTY NIDIUM_DEP_KEY_${dependency})
        if(NOT key)
            message(FATAL_ERROR "nidium_dependency(${name}): ${dependency} must be defined before")
        endif()
        list(APPEND keys "${key}")
    endforeach()
    _nidium_dep_hash_files(hashes ${DEP_WATCH})
    string(SHA256 build_key
        "${fetch_key}|${DEP_BUILD}|${DEP_BUILD_DIR}|${NIDIUM_DEPS_ENV}|${DEP_ENV}|${keys}|${hashes}")
    set_property(GLOBAL PROPERTY NIDIUM_DEP_KEY_${name} "${build_key}")

    set(outputs "")
    foreach(output ${DEP_INCLUDES} ${DEP_LIBRARIES} ${DEP_FILES})
        list(APPEND outputs "${dir}/${output}")
    endforeach()

    set(current "")
    if(EXISTS "${NIDIUM_DEPS_DIR}/.stamp/${build}.build")
        file(READ "${NIDIUM_DEPS_DIR}/.stamp/${build}.build" current)
    endif()
    if(NOT current STREQUAL build_key)
        file(REMOVE "${NIDIUM_DEPS_DIR}/.stamp/${build}.build")
        if(DEP_BUILD)
            set(log "${NIDIUM_DEPS_DIR}/.log/${build}.log")
            message(STATUS "${label}: building (${log})")
            _nidium_dep_run("${label}: build" "${dir}/${DEP_BUILD_DIR}"
                "${NIDIUM_DEPS_DIR}/.stamp/${build}.sh" "${log}" ${DEP_BUILD})
        endif()
        foreach(output ${outputs})
            if(NOT EXISTS "${output}")
                message(FATAL_ERROR "${label}: ${output} is missing")
            endif()
        endforeach()
        file(WRITE "${NIDIUM_DEPS_DIR}/.stamp/${build}.build" "${build_key}")
    endif()

    _nidium_dep_target(${name} "${dir}")
endfunction()
