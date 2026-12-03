---
title: "接口概述"
date: 2026-12-02
draft: false
series: go-tutorial
---

> Go语言里面设计最精妙的应该算interface， 在 Go 语言的语境中，当在谈论“接口”的时候，一定指的是接口类型。因为接口类型与其他数据类型不同，它是没法被实例化的。
更具体地说，既不能通过调用new函数或make函数创建出一个接口类型的值，也无法用字面量来表示一个接口类型的值。

对于某一个接口类型来说，如果没有任何数据类型可以作为它的实现，那么该接口的值就不可能存在。
**通过关键字type和interface，可以声明出接口类型**。接口类型的类型字面量与结构体类型的看起来有些相似，它们都用花括号包裹一些核心信息。只不过，结构体类型包裹的是它的字段声明，而接口类型包裹的是它的方法定义。
> ⚠️注意：接口类型声明中的这些方法所代表的就是该接口的方法集合。一个接口的方法集合就是它的全部特征。
对于任何数据类型，只要它的方法集合中完全包含了一个接口的全部特征（即全部的方法），那么它就一定是这个接口的实现类型。

## 什么是interface

接口是一种抽象类型，它仅提供一组方法，是多个方法声明的集合。在 Go 语言中，实现接口很简洁，不需要显式声明。 简单的说，interface是一组method签名的组合，通过interface来定义对象的一组行为。 怎样判定一个数据类型的某一个方法实现的就是某个接口类型中的某个方法呢？ 这有两个充分必要条件，一个是 **“两个方法的签名需要完全一致”**，另一个是 **“两个方法的名称要一模一样”**。显然，这比判断一个函数是否实现了某个函数类型要更加严格一些。

## interface 类型

interface类型定义了一组方法，如果某个对象实现了某个接口的所有方法，则该对象就实现了该接口，如下:
```go
type Human struct {
	name  string
	age   int
	phone string
}
type Student struct {
	Human  //匿名字段Human
	school string
	loan   float32
}
type Employee struct {
	Human   //匿名字段Human
	company string
	money   float32
}

//Human对象实现Sayhi方法
func (h *Human) SayHi() {
	fmt.Printf("Hi, I am %s you can call me on %s\n", h.name, h.phone)
}

// Human对象实现Sing方法
func (h *Human) Sing(lyrics string) {
	fmt.Println("La la, la la la, la la la la la...", lyrics)
}

//Human对象实现Guzzle方法
func (h *Human) Guzzle(beerStein string) {
	fmt.Println("Guzzle Guzzle Guzzle...", beerStein)
}

// Employee重载Human的Sayhi方法
func (e *Employee) SayHi() {
	fmt.Printf("Hi, I am %s, I work at %s. Call me on %s\n", e.name, e.company, e.phone) //此句可以分成多行
}

//Student实现BorrowMoney方法
func (s *Student) BorrowMoney(amount float32) {
	s.loan += amount // (again and again and...)
}

//Employee实现SpendSalary方法
func (e *Employee) SpendSalary(amount float32) {
	e.money -= amount // More vodka please!!! Get me through the day!
}

// 定义interface
type Men interface {
	SayHi()
	Sing(lyrics string)
	Guzzle(beerStein string)
}
type YoungChap interface {
	SayHi()
	Sing(song string)
	BorrowMoney(amount float32)
}
type ElderlyGent interface {
	SayHi()
	Sing(song string)
	SpendSalary(amount float32)
}


```
## 实现接口
如果一个具体类型要实现接口，那么必须实现接口类型定义中的所有方法。接口通常以 er 作为名称后缀，方法名是声明组成部分，但是方法的参数名可以不同或者省略。

## interface值

interface里面到底能存什么值呢？如果定义了一个interface的变量，那么这个变量里面可以存实现这个interface的任意类型的对象如下代码实现
```go
package main

import "fmt"

type Human struct {
	name  string
	age   int
	phone string
}
type Student struct {
	Human  //匿名字段
	school string
	loan   float32
}
type Employee struct {
	Human   //匿名字段
	company string
	money   float32
}

//Human实现SayHi方法
func (h Human) SayHi() {
	fmt.Printf("Hi, I am %s you can call me on %s\n", h.name, h.phone)
}

//Human实现Sing方法
func (h Human) Sing(lyrics string) {
	fmt.Println("La la la la...", lyrics)
}

//Employee重载Human的SayHi方法
func (e Employee) SayHi() {
	fmt.Printf("Hi, I am %s, I work at %s. Call me on %s\n", e.name,
		e.company, e.phone)
}

// Interface Men被Human,Student和Employee实现
// 因为这三个类型都实现了这两个方法
type Men interface {
	SayHi()
	Sing(lyrics string)
}

func main() {
	mike := Student{Human{"Mike", 25, "222-222-XXX"}, "MIT", 0.00}
	paul := Student{Human{"Paul", 26, "111-222-XXX"}, "Harvard", 100}
	sam := Employee{Human{"Sam", 36, "444-222-XXX"}, "Golang Inc.", 1000}
	tom := Employee{Human{"Tom", 37, "222-444-XXX"}, "Things Ltd.", 5000}
	//定义Men类型的变量i
	var i Men
	//i能存储Student
	i = mike
	fmt.Println("This is Mike, a Student:")
	i.SayHi()
	i.Sing("November rain")
	//i也能存储Employee
	i = tom
	fmt.Println("This is tom, an Employee:")
	i.SayHi()
	i.Sing("Born to be wild")
	//定义了slice Men
	fmt.Println("Let's use a slice of Men and see what happens")
	x := make([]Men, 3)
	//这三个都是不同类型的元素，但是他们实现了interface同一个接口
	x[0], x[1], x[2] = paul, sam, mike
	for _, value := range x {
		value.SayHi()
	}
}
```
以上代码，不难发现，interface 就是一组抽象的方法集合，它必须由其他非 interface类型实现，而不能自我实现，**在Go中通过interface实现了duck-typing：即"当看到一只鸟走起来像鸭子、游泳起来像鸭子、叫起来也像鸭子，那么这只鸟就可以被称为鸭子"**。

## 空interface

如果接口没有任何方法声明，那么就是一个空接口（interface{}），因为空接口类型对其实现类型没有任何要求，所以空接口类型可被赋值为任何类型的对象。一个接口类型的值有两部分，一个具体类型和该类型的一个值，二者称为接口的动态类型和动态值。
```go
// 定义a为空接口
var a interface{}
var i int = 5
s := "Hello world"
// a可以存储任意类型的数值
a = i
a = s
```

+ 作为函数参数：`func foo(v interface{})`
   行为：调用时可以传入 int、string、结构体、指针、切片、nil 等任意类型的值。Go 编译器会自动将该值“装箱”（包装成一个接口值，内部记录动态类型和动态值）。

注意（切片协变问题）：虽然单个值可以随意传，但 []int 不能直接传给期望 []interface{} 的函数（因为两者的内存布局不同）。如果需要接收任意类型的切片，参数本身应该写成 interface{}，而不是 []interface{}。

+ 作为函数返回值：`func bar() interface{}`
   行为：函数内部可以直接 return 任意具体类型的值（例如 return 42 或 return "hello"），调用方会收到一个 interface{} 类型的值。

代价（调用方需要拆箱）：返回后，调用方拿到的静态类型是 interface{}，不能直接当成原类型使用（比如不能直接做加减法或访问结构体字段），必须通过以下方式还原：
  + 类型断言：`val, ok := res.(int)`
  + 类型分支`（Type Switch）：switch v := res.(type) { ... }`
  + 反射（reflect 包）


一个函数把interface{}作为参数，那么他可以接受任意类型的值作为参数，如果一个函数返回interface{}，那么也就可以返回任意类型的值
{{< collapse summary="在 Go 1.18 之前，interface{} 是实现通用容器或通用函数" >}}
如 fmt.Println、json.Unmarshal的唯一手段。 但如果你现在的目的仅仅是“让一个函数能处理多种类型，同时保留原本的类型信息（不想写一堆类型断言）”，现代 Go 更推荐使用泛型：
```go
// 使用 any (即 interface{})：调用方拿到的是 any，需要手动断言
func IdentityAny(v any) any {
    return v
}

// 使用泛型：传入 int 就直接返回 int，无需类型断言，编译期类型安全
func IdentityGeneric[T any](v T) T {
    return v
}
```
{{< /collapse >}}

比如调用第三方 API 时，响应字段可能不固定，可以用 map[string]any 接收 JSON：
```go

package main

import (
    "encoding/json"
    "fmt"
)

func main() {
    data := []byte(`{"name":"Alice","age":30,"active":true}`)

    var result map[string]any
    if err := json.Unmarshal(data, &result); err != nil {
        panic(err)
    }

    fmt.Println("姓名：", result["name"])

    // 从 any 中取值时，需要做类型断言
    if age, ok := result["age"].(float64); ok {
        fmt.Println("年龄：", int(age))
    }
}
```
这里响应中的字段类型各不相同，any（也就是 interface{}）可以容纳字符串、数字、布尔值等。需要注意，JSON 数字默认会被解码为 float64

## interface 函数参数
