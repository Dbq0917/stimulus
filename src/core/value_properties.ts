import { Constructor } from "./constructor"
import { Controller } from "./controller"
import type { DataMap } from "./data_map"
import { readInheritableStaticObjectPairs } from "./inheritable_statics"
import { camelize, capitalize, dasherize } from "./string_helpers"
import { isSomething, hasProperty } from "./utils"

export function ValuePropertiesBlessing<T>(constructor: Constructor<T>) {
  const valueDefinitionPairs = readInheritableStaticObjectPairs<T, ValueTypeDefinition>(constructor, "values")
  const propertyDescriptorMap: PropertyDescriptorMap = {
    valueDescriptorMap: {
      get(this: Controller) {
        return valueDefinitionPairs.reduce((result, valueDefinitionPair) => {
          const valueDescriptor = parseValueDefinitionPair(valueDefinitionPair, this.identifier)
          const attributeName = this.data.getAttributeNameForKey(valueDescriptor.key)
          return Object.assign(result, { [attributeName]: valueDescriptor })
        }, {} as ValueDescriptorMap)
      },
    },
  }

  return valueDefinitionPairs.reduce((properties, valueDefinitionPair) => {
    return Object.assign(properties, propertiesForValueDefinitionPair(valueDefinitionPair))
  }, propertyDescriptorMap)
}

export function propertiesForValueDefinitionPair<T>(
  valueDefinitionPair: ValueDefinitionPair,
  controller?: string
): PropertyDescriptorMap {
  const definition = parseValueDefinitionPair(valueDefinitionPair, controller)
  const { key, encodingKey, encoding, name, reader: read, writer: write } = definition

  return {
    [name]: {
      get(this: Controller) {
        const value = this.data.get(key)
        if (value !== null) {
          return read(normalizeValueAttribute(this.data, definition) ?? value)
        } else {
          return definition.defaultValue
        }
      },

      set(this: Controller, value: T | undefined) {
        if (value === undefined) {
          this.data.delete(key)
          if (encoding) this.data.delete(encodingKey)
        } else {
          const encodedValue = write(value)

          if (this.data.get(key) !== encodedValue) {
            this.data.set(key, encodedValue)
          }

          if (encoding) this.data.set(encodingKey, encoding)
        }
      },
    },

    [`has${capitalize(name)}`]: {
      get(this: Controller): boolean {
        return this.data.has(key) || definition.hasCustomDefaultValue
      },
    },
  }
}

export type ValueDescriptor = {
  type: ValueType
  key: string
  encodingKey: string
  encoding?: ValueEncoding
  name: string
  defaultValue: ValueTypeDefault
  hasCustomDefaultValue: boolean
  reader: Reader
  legacyReader?: Reader
  writer: Writer
}

export type ValueDescriptorMap = { [attributeName: string]: ValueDescriptor }

export type ValueDefinitionMap = { [token: string]: ValueTypeDefinition }

export type ValueDefinitionPair = [string, ValueTypeDefinition]

export type ValueTypeConstant = typeof Array | typeof Boolean | typeof Number | typeof Object | typeof String

export type ValueTypeDefault = Array<any> | boolean | number | Object | string

export type ValueTypeObject = Partial<{ type: ValueTypeConstant; default: ValueTypeDefault }>

export type ValueTypeDefinition = ValueTypeConstant | ValueTypeDefault | ValueTypeObject

export type ValueType = "array" | "boolean" | "number" | "object" | "string"

export type ValueEncoding = "json"

function parseValueDefinitionPair([token, typeDefinition]: ValueDefinitionPair, controller?: string): ValueDescriptor {
  return valueDescriptorForTokenAndTypeDefinition({
    controller,
    token,
    typeDefinition,
  })
}

export function parseValueTypeConstant(constant?: ValueTypeConstant) {
  switch (constant) {
    case Array:
      return "array"
    case Boolean:
      return "boolean"
    case Number:
      return "number"
    case Object:
      return "object"
    case String:
      return "string"
  }
}

export function parseValueTypeDefault(defaultValue?: ValueTypeDefault) {
  switch (typeof defaultValue) {
    case "boolean":
      return "boolean"
    case "number":
      return "number"
    case "string":
      return "string"
  }

  if (Array.isArray(defaultValue)) return "array"
  if (Object.prototype.toString.call(defaultValue) === "[object Object]") return "object"
}

type ValueTypeObjectPayload = {
  controller?: string
  token: string
  typeObject: ValueTypeObject
}

export function parseValueTypeObject(payload: ValueTypeObjectPayload) {
  const { controller, token, typeObject } = payload

  const hasType = isSomething(typeObject.type)
  const hasDefault = isSomething(typeObject.default)

  const fullObject = hasType && hasDefault
  const onlyType = hasType && !hasDefault
  const onlyDefault = !hasType && hasDefault

  const typeFromObject = parseValueTypeConstant(typeObject.type)
  const typeFromDefaultValue = parseValueTypeDefault(payload.typeObject.default)

  if (onlyType) return typeFromObject
  if (onlyDefault) return typeFromDefaultValue

  if (typeFromObject !== typeFromDefaultValue) {
    const propertyPath = controller ? `${controller}.${token}` : token

    throw new Error(
      `The specified default value for the Stimulus Value "${propertyPath}" must match the defined type "${typeFromObject}". The provided default value of "${typeObject.default}" is of type "${typeFromDefaultValue}".`
    )
  }

  if (fullObject) return typeFromObject
}

type ValueTypeDefinitionPayload = {
  controller?: string
  token: string
  typeDefinition: ValueTypeDefinition
}

export function parseValueTypeDefinition(payload: ValueTypeDefinitionPayload): ValueType {
  const { controller, token, typeDefinition } = payload

  const typeObject = { controller, token, typeObject: typeDefinition as ValueTypeObject }

  const typeFromObject = parseValueTypeObject(typeObject as ValueTypeObjectPayload)
  const typeFromDefaultValue = parseValueTypeDefault(typeDefinition as ValueTypeDefault)
  const typeFromConstant = parseValueTypeConstant(typeDefinition as ValueTypeConstant)

  const type = typeFromObject || typeFromDefaultValue || typeFromConstant

  if (type) return type

  const propertyPath = controller ? `${controller}.${typeDefinition}` : token

  throw new Error(`Unknown value type "${propertyPath}" for "${token}" value`)
}

export function defaultValueForDefinition(typeDefinition: ValueTypeDefinition): ValueTypeDefault {
  const constant = parseValueTypeConstant(typeDefinition as ValueTypeConstant)
  if (constant) return defaultValuesByType[constant]

  const hasDefault = hasProperty(typeDefinition, "default")
  const hasType = hasProperty(typeDefinition, "type")
  const typeObject = typeDefinition as ValueTypeObject

  if (hasDefault) return typeObject.default!

  if (hasType) {
    const { type } = typeObject
    const constantFromType = parseValueTypeConstant(type)

    if (constantFromType) return defaultValuesByType[constantFromType]
  }

  return typeDefinition
}

function valueDescriptorForTokenAndTypeDefinition(payload: ValueTypeDefinitionPayload) {
  const { token, typeDefinition } = payload

  const key = `${dasherize(token)}-value`
  const encodingKey = `${key}-encoding`
  const type = parseValueTypeDefinition(payload)
  const encoding = valueEncodings[type]
  return {
    type,
    key,
    encodingKey,
    encoding,
    name: camelize(key),
    get defaultValue() {
      return defaultValueForDefinition(typeDefinition)
    },
    get hasCustomDefaultValue() {
      const typeObject = typeDefinition as ValueTypeObject
      const hasOnlyType =
        hasProperty(typeObject, "type") &&
        !hasProperty(typeObject, "default") &&
        parseValueTypeConstant(typeObject.type) !== undefined

      return !hasOnlyType && parseValueTypeDefault(typeDefinition) !== undefined
    },
    reader: readers[type],
    legacyReader: legacyReaders[type],
    writer: writers[type] || writers.default,
  }
}

const valueEncodings: { [type: string]: ValueEncoding } = {
  array: "json",
  object: "json",
}

const defaultValuesByType = {
  get array() {
    return []
  },
  boolean: false,
  number: 0,
  get object() {
    return {}
  },
  string: "",
}

type Reader = (value: string) => any

export function normalizeValueAttribute(data: DataMap, descriptor: ValueDescriptor): string | null {
  const rawValue = data.get(descriptor.key)
  if (rawValue === null) return null

  const { encoding, encodingKey, legacyReader, writer } = descriptor
  if (!encoding || data.get(encodingKey) === encoding) return rawValue

  const rawValueIsJSON = isJSON(rawValue)
  const rawValueHasExpectedType = isJSONValueOfType(rawValue, descriptor.type)

  if (rawValueIsJSON && !rawValueHasExpectedType) {
    return rawValue
  }

  const value = legacyReader ? legacyReader(rawValue) : descriptor.reader(rawValue)
  const encodedValue = rawValueHasExpectedType ? rawValue : writer(value)

  if (encodedValue !== rawValue) {
    data.set(descriptor.key, encodedValue)
  }

  data.set(encodingKey, encoding)
  return encodedValue
}

function isJSONValueOfType(value: string, type: ValueType): boolean {
  try {
    const parsed = JSON.parse(value)

    if (type === "array") {
      return Array.isArray(parsed)
    } else if (type === "object") {
      return parsed !== null && typeof parsed == "object" && !Array.isArray(parsed)
    }
  } catch {
    return false
  }

  return false
}

const readers: { [type: string]: Reader } = {
  array(value: string): any[] {
    const array = JSON.parse(value)
    if (!Array.isArray(array)) {
      throw new TypeError(
        `expected value of type "array" but instead got value "${value}" of type "${parseValueTypeDefault(array)}"`
      )
    }
    return array
  },

  boolean(value: string): boolean {
    return !(value == "0" || String(value).toLowerCase() == "false")
  },

  number(value: string): number {
    return Number(value.replace(/_/g, ""))
  },

  object(value: string): object {
    const object = JSON.parse(value)
    if (object === null || typeof object != "object" || Array.isArray(object)) {
      throw new TypeError(
        `expected value of type "object" but instead got value "${value}" of type "${parseValueTypeDefault(object)}"`
      )
    }
    return object
  },

  string(value: string): string {
    return value
  },
}

const legacyReaders: { [type: string]: Reader } = {
  array: readLegacyArray,
  object: readLegacyObject,
}

function readLegacyArray(value: string): any[] {
  const trimmedValue = value.trim()
  if (trimmedValue === "") return []

  if (isJSON(value)) {
    return readers.array(value)
  }

  return trimmedValue.split(",").map((item) => decodeLegacyComponent(item.trim()))
}

function readLegacyObject(value: string): object {
  const trimmedValue = value.trim()
  if (trimmedValue === "") return {}

  if (isJSON(value)) {
    return readers.object(value)
  }

  const object: { [key: string]: string } = {}

  for (const pair of trimmedValue.split(";")) {
    const trimmedPair = pair.trim()
    if (trimmedPair === "") continue

    const separatorIndex = trimmedPair.indexOf(":")
    if (separatorIndex === -1) {
      object[decodeLegacyComponent(trimmedPair)] = ""
    } else {
      const key = trimmedPair.slice(0, separatorIndex).trim()
      const item = trimmedPair.slice(separatorIndex + 1).trim()
      object[decodeLegacyComponent(key)] = decodeLegacyComponent(item)
    }
  }

  return object
}

function isJSON(value: string): boolean {
  try {
    JSON.parse(value)
    return true
  } catch {
    return false
  }
}

function decodeLegacyComponent(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

type Writer = (value: any) => string

const writers: { [type: string]: Writer } = {
  default: writeString,
  array: writeJSON,
  object: writeJSON,
}

function writeJSON(value: any) {
  return JSON.stringify(value)
}

function writeString(value: any) {
  return `${value}`
}
