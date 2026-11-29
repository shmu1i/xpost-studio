package studio.xpost.platform

import org.khronos.webgl.Int8Array
import org.khronos.webgl.toByteArray
import org.khronos.webgl.toInt8Array

actual fun ByteArray.toJsBytes(): Int8Array = toInt8Array()

actual fun Int8Array.toKotlinBytes(): ByteArray = toByteArray()
