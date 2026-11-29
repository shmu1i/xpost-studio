package studio.xpost.platform

import org.khronos.webgl.Int8Array

actual fun ByteArray.toJsBytes(): Int8Array = unsafeCast<Int8Array>()

actual fun Int8Array.toKotlinBytes(): ByteArray = unsafeCast<ByteArray>()
